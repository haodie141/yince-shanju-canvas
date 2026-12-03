package app

import (
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

// Only user-editable media options cross the approval boundary. Targets,
// references, prompt, snapshot and generation mode remain server-authored.
type CloudAgentMediaSettings struct {
	LogicalModelID  string                        `json:"logicalModelId,omitempty"`
	ChannelID       string                        `json:"channelId,omitempty"`
	ChannelModelKey string                        `json:"channelModelKey,omitempty"`
	ImageModels     []CloudAgentImageModelSetting `json:"imageModels,omitempty"`
	// BatchItems 标记批量审批里每个条目按「单张」还是「多模型候选」生成；
	// 只影响图片批次，人物等需要多方案对比的资产可以单独开启候选。
	BatchItems      []CloudAgentBatchItemMode `json:"batchItems,omitempty"`
	Size            string                    `json:"size"`
	ImageResolution string                    `json:"imageResolution,omitempty"`
	ImageParameters string                    `json:"imageParameters,omitempty"`
	Quality         string                    `json:"quality"`
	DurationSeconds *int                      `json:"durationSeconds,omitempty"`
	ItemDurations   []struct {
		NodeID          string `json:"nodeId"`
		DurationSeconds int    `json:"durationSeconds"`
	} `json:"itemDurations,omitempty"`
	VideoGenerateAudio         *bool `json:"videoGenerateAudio,omitempty"`
	VideoWatermark             *bool `json:"videoWatermark,omitempty"`
	VideoArkPrivateAssetUpload *bool `json:"videoArkPrivateAssetUpload,omitempty"`
}

// CloudAgentBatchItemMode 是批量审批条目的生成方式：single=只生成 1 张，
// batch=按选中的模型 × 张数生成候选。
type CloudAgentBatchItemMode struct {
	NodeID string `json:"nodeId"`
	Mode   string `json:"mode"`
}

// CloudAgentImageModelSetting 描述多模型批量生成里的一个模型和它的张数。
// 同一份提示词会按「模型 × 张数」拆成独立任务，每任务只生成一张。
type CloudAgentImageModelSetting struct {
	LogicalModelID  string `json:"logicalModelId,omitempty"`
	ChannelID       string `json:"channelId,omitempty"`
	ChannelModelKey string `json:"channelModelKey,omitempty"`
	Count           int    `json:"count"`
	// 每个模型可携带自己的画幅/清晰度：不同模型可能用像素或比例表达画幅。
	Size            *string `json:"size,omitempty"`
	ImageResolution *string `json:"imageResolution,omitempty"`
	Quality         *string `json:"quality,omitempty"`
	ImageParameters *string `json:"imageParameters,omitempty"`
}

const (
	cloudAgentImageModelsMaxModels   = 3
	cloudAgentImageModelsMaxPerModel = 3
	cloudAgentImageModelsMaxTotal    = 9
)

// updateCloudAgentMediaApproval rebuilds the complete prepared admission for an
// edited approval. It is called inside MutateCloudAgent so the new prepared
// hash, resource lease set and runtime checkpoint commit atomically.
func (s *Service) updateCloudAgentMediaApproval(repo *repository.Repository, run *model.CloudAgentExecution, state *cloudAgentRuntime, settings CloudAgentMediaSettings) error {
	if state == nil || state.Approval == nil {
		return creationConflict("审批不存在或已过期")
	}
	call := state.Approval.Call
	if call.Function.Name == "generate_media_batch" {
		return s.updateCloudAgentMediaBatchApproval(repo, run, state, settings)
	}
	if call.Function.Name != "generate_media" {
		return BadAuthRequest("当前审批不是媒体生成，不能修改生成参数")
	}
	var args cloudAgentMediaArgs
	if err := decodeCloudAgentJSONObject(call.Function.Arguments, &args); err != nil {
		return err
	}
	if len(settings.ImageModels) > 0 {
		if args.Mode != "image" {
			return BadAuthRequest("多模型批量生成仅支持图片生成")
		}
		return s.updateCloudAgentImageModelsApproval(repo, run, state, args, settings)
	}
	// 上一次编辑可能已经登记过多模型批次；改回单模型时要清掉它，避免批准后仍按旧批次执行。
	if state.MediaBatch != nil && state.MediaBatch.ID == state.Approval.ID {
		state.MediaBatch = nil
	}
	if err := applyCloudAgentMediaApprovalSettings(&args, settings); err != nil {
		return err
	}
	raw, err := json.Marshal(args)
	if err != nil {
		return err
	}
	call.Function.Arguments = string(raw)
	req, plan, err := s.prepareCloudAgentMedia(run, state, call)
	if err != nil {
		return err
	}
	task, preparation, err := s.prepareCloudAgentEditedMedia(run, state, &req, plan)
	if err != nil {
		return err
	}
	args = plan.Args
	raw, err = json.Marshal(args)
	if err != nil {
		return err
	}
	call.Function.Arguments = string(raw)
	name, err := s.cloudAgentMediaModelName(args)
	if err != nil {
		return err
	}
	canvas, err := repo.CanvasProjectForUser(run.UserID, state.Request.CanvasID)
	if err != nil {
		return err
	}
	doc, err := creationDocument(canvas.PayloadJSON)
	if err != nil {
		return err
	}
	prepared, err := prepareCloudAgentMediaApproval(repo, run.UserID, doc, plan, req, task, preparation.Order)
	if err != nil {
		return err
	}
	// Editing an approval changes the prepared inputs and quote, but it is still
	// the same user-approved generation intent until the user submits a new
	// generation from the canvas.
	if previous := state.Approval.Prepared; previous != nil && previous.GenerationID != "" {
		prepared.GenerationID = previous.GenerationID
		prepared.Hash = creationHash(prepared)
	}
	if err := replaceCloudAgentPreparedLeases(repo, run.UserID, run.ID, state.Approval.ID, prepared); err != nil {
		return err
	}
	state.Calls[state.CallIndex] = call
	state.Approval.Call = call
	state.Approval.CallHash = cloudAgentApprovalCallHash(call)
	state.Approval.ModelName = name
	state.Approval.Preview = cloudAgentMediaApprovalPreview(plan, name)
	state.Approval.Prepared = prepared
	return nil
}

// updateCloudAgentImageModelsApproval 把一次图片审批展开成「模型 × 张数」的独立任务计划：
// 同一提示词、同一组参考与规格，每个模型一个批次节点，第 2 张起作为子节点。
// 批准后由现有批量执行器并发提交、逐条回写，继续复用批次恢复与预算校验。
func (s *Service) updateCloudAgentImageModelsApproval(repo *repository.Repository, run *model.CloudAgentExecution, state *cloudAgentRuntime, args cloudAgentMediaArgs, settings CloudAgentMediaSettings) error {
	if state == nil || state.Approval == nil {
		return creationConflict("审批不存在或已过期")
	}
	if args.Mode != "image" {
		return BadAuthRequest("多模型批量生成仅支持图片生成")
	}
	if len(settings.ImageModels) == 0 || len(settings.ImageModels) > cloudAgentImageModelsMaxModels {
		return BadAuthRequest(fmt.Sprintf("一次最多选择 %d 个模型", cloudAgentImageModelsMaxModels))
	}
	if settings.DurationSeconds != nil || settings.VideoGenerateAudio != nil || settings.VideoWatermark != nil || settings.VideoArkPrivateAssetUpload != nil {
		return BadAuthRequest("视频参数仅适用于视频生成审批")
	}
	totalCount := 0
	seen := map[string]bool{}
	for index := range settings.ImageModels {
		model := settings.ImageModels[index]
		if strings.TrimSpace(model.LogicalModelID) == "" && (strings.TrimSpace(model.ChannelID) == "" || strings.TrimSpace(model.ChannelModelKey) == "") {
			return BadAuthRequest(fmt.Sprintf("第 %d 个模型缺少有效的模型选择", index+1))
		}
		selectionKey := model.LogicalModelID + "\x00" + model.ChannelID + "\x00" + model.ChannelModelKey
		if seen[selectionKey] {
			return BadAuthRequest("同一模型不能重复选择，请合并生成数量")
		}
		seen[selectionKey] = true
		if model.Count < 1 || model.Count > cloudAgentImageModelsMaxPerModel {
			return BadAuthRequest(fmt.Sprintf("每个模型可生成 1 到 %d 张", cloudAgentImageModelsMaxPerModel))
		}
		totalCount += model.Count
	}
	if totalCount > cloudAgentImageModelsMaxTotal {
		return BadAuthRequest(fmt.Sprintf("一次最多生成 %d 张，请减少模型或张数", cloudAgentImageModelsMaxTotal))
	}
	base := args
	base.ConfigurationChange = nil
	base.Size, base.ImageResolution, base.Quality = settings.Size, settings.ImageResolution, settings.Quality
	// 每个任务只负责一张：清掉内联参数里可能继承的批量数量，避免单条再生成多张。
	base.ImageParameters = cloudAgentImageParametersWithSingleCount(settings.ImageParameters)
	base.VideoGenerateAudio, base.VideoWatermark, base.VideoArkPrivateAssetUpload = nil, nil, nil
	call := state.Approval.Call
	// 审批调用保留「第一个模型 + 共享规格」，前端等待 approval_decided 时按它核对表单，
	// 其余模型与张数只存在于内部拆单计划里。
	callArgs := base
	callArgs.LogicalModelID = settings.ImageModels[0].LogicalModelID
	callArgs.ChannelID = settings.ImageModels[0].ChannelID
	callArgs.ChannelModelKey = settings.ImageModels[0].ChannelModelKey
	if raw, err := json.Marshal(callArgs); err != nil {
		return err
	} else {
		call.Function.Arguments = string(raw)
	}
	batch := &cloudAgentMediaBatch{
		ID: state.Approval.ID, CallID: call.ID, Mode: "image", Phase: cloudAgentMediaBatchPhaseApproval,
		Concurrency: cloudAgentMediaBatchDefaultSlots, MaxRetries: 0,
		Items: make([]cloudAgentMediaBatchItem, 0, totalCount),
	}
	resourceIDs := []string{}
	resourceSeen := map[string]bool{}
	modelNames := make([]string, 0, len(settings.ImageModels))
	modelCounts := make([]int, 0, len(settings.ImageModels))
	groupTitles := make([]string, 0, len(settings.ImageModels))
	groupRootIDs := make([]string, 0, len(settings.ImageModels))
	var totalAmount int64
	for modelIndex, model := range settings.ImageModels {
		rootID := base.NodeID
		if modelIndex > 0 {
			rootID = cloudAgentID(run.UserID, fmt.Sprintf("%s:media-node:%s:model:%d", run.ID, call.ID, modelIndex))
		}
		groupStart := len(batch.Items)
		childIDs := make([]string, 0, model.Count-1)
		modelName := ""
		for imageIndex := 0; imageIndex < model.Count; imageIndex++ {
			nodeID := rootID
			if imageIndex > 0 {
				nodeID = cloudAgentID(run.UserID, fmt.Sprintf("%s:media-node:%s:model:%d:image:%d", run.ID, call.ID, modelIndex, imageIndex))
				childIDs = append(childIDs, nodeID)
			}
			itemArgs := base
			itemArgs.NodeID = nodeID
			itemArgs.LogicalModelID, itemArgs.ChannelID, itemArgs.ChannelModelKey = model.LogicalModelID, model.ChannelID, model.ChannelModelKey
			// 每个模型的一条任务使用它自己适配过的画幅/清晰度；未提供时沿用共享规格。
			if model.Size != nil {
				itemArgs.Size = *model.Size
			}
			if model.ImageResolution != nil {
				itemArgs.ImageResolution = *model.ImageResolution
			}
			if model.Quality != nil {
				itemArgs.Quality = *model.Quality
			}
			if model.ImageParameters != nil {
				itemArgs.ImageParameters = cloudAgentImageParametersWithSingleCount(*model.ImageParameters)
			}
			itemCall, err := cloudAgentMediaBatchItemCall(call.ID, len(batch.Items), itemArgs)
			if err != nil {
				return err
			}
			req, plan, err := s.prepareCloudAgentMedia(run, state, itemCall)
			if err != nil {
				return err
			}
			task, preparation, err := s.prepareCloudAgentEditedMedia(run, state, &req, plan)
			if err != nil {
				return err
			}
			resolvedHash, err := cloudAgentResolvedMediaHash(task)
			if err != nil {
				return err
			}
			specHash, err := cloudAgentResolvedMediaSpecHash(task)
			if err != nil {
				return err
			}
			if modelName == "" {
				if modelName, err = s.cloudAgentMediaModelName(plan.Args); err != nil {
					return err
				}
			}
			title := base.Title
			if modelIndex > 0 {
				title = truncateRunes(title+" · "+modelName, 240)
			}
			if imageIndex > 0 {
				title = truncateRunes(fmt.Sprintf("%s · %d", title, imageIndex+1), 240)
			}
			stored := plan.Args
			stored.Prompt, stored.SnapshotHash, stored.ConfigurationChange = itemArgs.Prompt, "", nil
			stored.Title = title
			rawItem, err := json.Marshal(stored)
			if err != nil {
				return err
			}
			item := cloudAgentMediaBatchItem{
				NodeID: nodeID, Title: title, Arguments: string(rawItem),
				ResolvedHash: resolvedHash, SpecHash: specHash,
				Status: cloudAgentMediaBatchItemPending,
			}
			if imageIndex > 0 {
				item.GroupRootID = rootID
			}
			if preparation.Order != nil {
				item.Amount = preparation.Order.AmountMicrocredits
			}
			item.ResourceIDs = cloudAgentMediaBatchResourceIDs(req.Input)
			for _, id := range item.ResourceIDs {
				if !resourceSeen[id] {
					resourceSeen[id] = true
					resourceIDs = append(resourceIDs, id)
				}
			}
			totalAmount += item.Amount
			batch.Items = append(batch.Items, item)
		}
		if len(childIDs) > 0 {
			batch.Items[groupStart].GroupChildIDs = childIDs
		}
		modelNames = append(modelNames, modelName)
		modelCounts = append(modelCounts, model.Count)
		groupTitles = append(groupTitles, batch.Items[groupStart].Title)
		groupRootIDs = append(groupRootIDs, batch.Items[groupStart].NodeID)
	}
	budget := state.Request.Budget
	if budget.MaxGenerationTasks > 0 && state.Generations+len(batch.Items) > budget.MaxGenerationTasks {
		return BadAuthRequest("多模型批量生成超过本轮生成次数预算，请减少模型或张数")
	}
	orders, err := repo.BillingOrdersByTaskIDs(run.UserID, state.TaskIDs)
	if err != nil {
		return err
	}
	remaining := int64(math.Floor(budget.MaxCredits * float64(CreditScale)))
	for _, order := range orders {
		remaining -= order.AmountMicrocredits
	}
	if totalAmount > remaining {
		return BadAuthRequest("多模型批量生成超过本轮积分预算，请减少模型或张数")
	}
	batch.CapMicrocredits = totalAmount
	batch.ModelName = strings.Join(modelNames, "、")
	if raw, err := json.Marshal(batch); err != nil {
		return err
	} else if len(raw) > cloudAgentMediaBatchStateLimit {
		return BadAuthRequest("多模型批量生成内容过长，请减少模型或张数")
	}
	if err := repo.ReplaceCloudAgentResourceLeases(run.UserID, run.ID, state.Approval.ID, resourceIDs, time.Now().UTC().Add(cloudAgentMediaBatchLeaseLifetime)); err != nil {
		return err
	}
	state.MediaBatch = batch
	state.Calls[state.CallIndex] = call
	state.Approval.Call = call
	state.Approval.CallHash = cloudAgentApprovalCallHash(call)
	state.Approval.Prepared = nil
	state.Approval.ModelName = batch.ModelName + fmt.Sprintf("（%d 张）", len(batch.Items))
	state.Approval.Preview = cloudAgentImageModelsApprovalPreview(batch.ModelName, groupRootIDs, groupTitles, modelNames, modelCounts)
	return nil
}

func cloudAgentImageModelsApprovalPreview(modelName string, rootIDs, titles, modelNames []string, counts []int) cloudAgentApprovalPreview {
	plan := make([]string, 0, len(modelNames))
	for index := range modelNames {
		plan = append(plan, fmt.Sprintf("%s × %d 张", modelNames[index], counts[index]))
	}
	items := make([]cloudAgentApprovalPreviewItem, 0, len(rootIDs))
	for index, rootID := range rootIDs {
		name := modelName
		count := 0
		if index < len(modelNames) {
			name = modelNames[index]
		}
		if index < len(counts) {
			count = counts[index]
		}
		items = append(items, cloudAgentApprovalPreviewItem{
			Operation: "generate_media", NodeID: rootID, NodeTitle: truncateRunes(titles[index], 120),
			NodeType: "image", NodeTypeLabel: "图片",
			Details: []string{"模型：" + name, fmt.Sprintf("数量：%d 张", count)},
			Summary: "生成图片《" + truncateRunes(titles[index], 60) + "》",
		})
	}
	return cloudAgentApprovalPreview{
		Kind: "media_generation", Title: "确认批量生成图片",
		Description: "将同一提示词按所选模型分别生成：" + strings.Join(plan, "；") +
			"。批准后逐张提交收费任务并并发生成，结果自动回写画布；拒绝则保留草稿、不产生扣费。",
		Items: items,
	}
}

// cloudAgentImageParametersWithSingleCount 把内联 imageParameters 里的数量固定为 1；
// 「模型 × 张数」由外层拆单控制，单条任务不能再扩成多张。
func cloudAgentImageParametersWithSingleCount(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return raw
	}
	var params map[string]any
	if err := json.Unmarshal([]byte(raw), &params); err != nil || params == nil {
		return raw
	}
	if _, exists := params["count"]; !exists {
		return raw
	}
	params["count"] = float64(1)
	encoded, err := json.Marshal(params)
	if err != nil {
		return raw
	}
	return string(encoded)
}

func applyCloudAgentMediaApprovalSettings(args *cloudAgentMediaArgs, settings CloudAgentMediaSettings) error {
	if len(settings.ImageModels) > 0 {
		return BadAuthRequest("多模型批量生成仅支持图片生成")
	}
	if args.Mode != "image" && args.Mode != "video" {
		return BadAuthRequest("仅图片或视频生成审批支持修改模型和规格")
	}
	args.LogicalModelID, args.ChannelID, args.ChannelModelKey = settings.LogicalModelID, settings.ChannelID, settings.ChannelModelKey
	// These settings now come directly from the user, not the Agent's proposal.
	args.ConfigurationChange = nil
	args.Size, args.ImageResolution, args.Quality = settings.Size, settings.ImageResolution, settings.Quality
	args.ImageParameters = settings.ImageParameters
	if args.Mode == "video" {
		if settings.DurationSeconds != nil {
			if *settings.DurationSeconds < 0 {
				return BadAuthRequest("视频时长不能为负数")
			}
			args.Duration = *settings.DurationSeconds
		}
		args.VideoGenerateAudio = settings.VideoGenerateAudio
		args.VideoWatermark = settings.VideoWatermark
		args.VideoArkPrivateAssetUpload = settings.VideoArkPrivateAssetUpload
	}
	if args.Mode == "image" && (settings.DurationSeconds != nil || settings.VideoGenerateAudio != nil || settings.VideoWatermark != nil || settings.VideoArkPrivateAssetUpload != nil) {
		return BadAuthRequest("视频参数仅适用于视频生成审批")
	}
	return nil
}

func (s *Service) prepareCloudAgentEditedMedia(run *model.CloudAgentExecution, state *cloudAgentRuntime, req *CreateTaskRequest, plan *cloudAgentMediaPlan) (*model.Task, *creationTaskPreparation, error) {
	// Dry admission uses the same model, ownership and option checks as task
	// submission, without reserving credits or creating a generation task.
	// DecideCloudAgentApproval already holds storageMu for this mutation.
	preparation := &creationTaskPreparation{}
	req.creationPrepare = preparation
	req.callerHoldsStorageMu = true
	task, err := s.CreateTask(run.UserID, *req)
	if err != nil {
		return nil, nil, err
	}
	var resolved map[string]any
	if err := json.Unmarshal([]byte(task.InputJSON), &resolved); err != nil {
		return nil, nil, err
	}
	requested, _ := req.Input["config"].(map[string]any)
	if cloudAgentImageTierSelectorConsumed(requested, resolved) {
		// 用户在审批卡里点选的档位已换算进像素尺寸，不再作为质量参数参与核对。
		delete(requested, "quality")
		plan.Args.Quality = ""
	}
	if err := validateCloudAgentResolvedMediaOptions(requested, resolved); err != nil {
		return nil, nil, err
	}
	if err := applyCloudAgentResolvedMediaDefaults(req, plan, task); err != nil {
		return nil, nil, err
	}
	if err := validateCloudAgentMediaBudget(plan.Args, state); err != nil {
		return nil, nil, err
	}
	return task, preparation, nil
}

// Batch edits retain the server-prepared targets, prompts and references. Only
// editable settings are replaced, and every item is admitted again before the
// quote, leases and approval checkpoint are replaced in the same transaction.
func (s *Service) updateCloudAgentMediaBatchApproval(repo *repository.Repository, run *model.CloudAgentExecution, state *cloudAgentRuntime, settings CloudAgentMediaSettings) error {
	previous := state.MediaBatch
	call := state.Approval.Call
	if previous == nil || previous.ID != state.Approval.ID || previous.CallID != call.ID || previous.Phase != cloudAgentMediaBatchPhaseApproval {
		return creationConflict("批量生成审批不存在或已过期")
	}
	if len(settings.ImageModels) > 0 || len(settings.BatchItems) > 0 {
		return s.updateCloudAgentImageModelsBatchApproval(repo, run, state, settings)
	}
	args, err := decodeCloudAgentMediaBatchArgs(call.Function.Arguments)
	if err != nil {
		return err
	}
	source := cloudAgentMediaBatchSourceItems(previous)
	if len(args.Items) != len(source) {
		return creationConflict("批量生成审批条目已变化")
	}
	durations := map[string]int{}
	for _, item := range settings.ItemDurations {
		if args.Mode != "video" || item.DurationSeconds <= 0 || durations[item.NodeID] != 0 {
			return BadAuthRequest("视频时长设置无效")
		}
		durations[item.NodeID] = item.DurationSeconds
	}
	if len(durations) > 0 && len(durations) != len(args.Items) {
		return BadAuthRequest("视频时长设置与批量条目不一致")
	}
	batch := *previous
	batch.Items = make([]cloudAgentMediaBatchItem, 0, len(source))
	prepared := make([]cloudAgentMediaBatchPrepared, 0, len(source))
	resourceIDs := []string{}
	seen := map[string]bool{}
	var total int64
	videoSeconds := 0
	for index, item := range source {
		if item.NodeID != args.Items[index].NodeID || item.Status != cloudAgentMediaBatchItemPending || item.Attempts != 0 {
			return creationConflict("批量生成审批条目已变化")
		}
		var itemArgs cloudAgentMediaArgs
		if err := decodeCloudAgentJSONObject(item.Arguments, &itemArgs); err != nil {
			return err
		}
		if itemArgs.Mode != args.Mode || itemArgs.NodeID != item.NodeID {
			return creationConflict("批量生成审批条目不一致")
		}
		itemSettings := settings
		if len(durations) > 0 {
			duration := durations[item.NodeID]
			if duration == 0 {
				return BadAuthRequest("视频时长设置与批量条目不一致")
			}
			itemSettings.DurationSeconds = &duration
		}
		if err := applyCloudAgentMediaApprovalSettings(&itemArgs, itemSettings); err != nil {
			return err
		}
		itemCall, err := cloudAgentMediaBatchItemCall(call.ID, index, itemArgs)
		if err != nil {
			return err
		}
		// Keep the approval in the state: user-selected settings must not be
		// replaced by the Agent's configuration inheritance rules.
		req, plan, err := s.prepareCloudAgentMedia(run, state, itemCall)
		if err != nil {
			return err
		}
		task, preparation, err := s.prepareCloudAgentEditedMedia(run, state, &req, plan)
		if err != nil {
			return err
		}
		item.ResolvedHash, err = cloudAgentResolvedMediaHash(task)
		if err != nil {
			return err
		}
		item.SpecHash, err = cloudAgentResolvedMediaSpecHash(task)
		if err != nil {
			return err
		}
		name, err := s.cloudAgentMediaModelName(plan.Args)
		if err != nil {
			return err
		}
		stored := plan.Args
		stored.Prompt, stored.SnapshotHash, stored.ConfigurationChange = itemArgs.Prompt, "", nil
		raw, err := json.Marshal(stored)
		if err != nil {
			return err
		}
		item.Arguments, item.Duration, item.Amount = string(raw), stored.Duration, 0
		if preparation.Order != nil {
			item.Amount = preparation.Order.AmountMicrocredits
		}
		item.ResourceIDs = cloudAgentMediaBatchResourceIDs(req.Input)
		for _, id := range item.ResourceIDs {
			if !seen[id] {
				seen[id] = true
				resourceIDs = append(resourceIDs, id)
			}
		}
		total += item.Amount
		videoSeconds += item.Duration
		batch.Items = append(batch.Items, item)
		prepared = append(prepared, cloudAgentMediaBatchPrepared{plan: plan, item: item, model: name})
		if index == 0 {
			batch.ModelName = name
			args.LogicalModelID, args.ChannelID, args.ChannelModelKey = stored.LogicalModelID, stored.ChannelID, stored.ChannelModelKey
			args.Size, args.Quality, args.ImageResolution, args.ImageParameters = stored.Size, stored.Quality, stored.ImageResolution, stored.ImageParameters
			args.VideoGenerateAudio, args.VideoWatermark, args.VideoArkPrivateAssetUpload = stored.VideoGenerateAudio, stored.VideoWatermark, stored.VideoArkPrivateAssetUpload
		}
		// An explicit duration applies to the whole batch, including items
		// that previously had individual overrides. Omission preserves them.
		if settings.DurationSeconds != nil || len(durations) > 0 {
			args.Items[index].Duration = stored.Duration
			if len(durations) == 0 {
				args.Duration = stored.Duration
			}
		}
	}
	budget := state.Request.Budget
	if budget.MaxGenerationTasks > 0 && state.Generations+len(batch.Items) > budget.MaxGenerationTasks {
		return BadAuthRequest("批量生成超过本轮生成次数预算")
	}
	if args.Mode == "video" && budget.MaxVideoSeconds > 0 && state.VideoSeconds+videoSeconds > budget.MaxVideoSeconds {
		return BadAuthRequest("批量生成超过本轮视频时长预算")
	}
	orders, err := repo.BillingOrdersByTaskIDs(run.UserID, state.TaskIDs)
	if err != nil {
		return err
	}
	remaining := int64(math.Floor(budget.MaxCredits * float64(CreditScale)))
	for _, order := range orders {
		remaining -= order.AmountMicrocredits
	}
	if total > remaining {
		return BadAuthRequest("批量生成超过本轮积分预算")
	}
	batch.CapMicrocredits = total * int64(1+batch.MaxRetries)
	if raw, err := json.Marshal(batch); err != nil {
		return err
	} else if len(raw) > cloudAgentMediaBatchStateLimit {
		return BadAuthRequest("批量生成审批内容过长，请拆分批次")
	}
	raw, err := json.Marshal(args)
	if err != nil {
		return err
	}
	call.Function.Arguments = string(raw)
	if err := repo.ReplaceCloudAgentResourceLeases(run.UserID, run.ID, state.Approval.ID, resourceIDs, time.Now().UTC().Add(cloudAgentMediaBatchLeaseLifetime)); err != nil {
		return err
	}
	state.MediaBatch = &batch
	state.Calls[state.CallIndex] = call
	state.Approval.Call = call
	state.Approval.CallHash = cloudAgentApprovalCallHash(call)
	state.Approval.ModelName = batch.ModelName
	state.Approval.Preview = cloudAgentMediaBatchApprovalPreview(&batch, prepared)
	return nil
}

// updateCloudAgentImageModelsBatchApproval 把批量图片审批按条目展开：
// 标记为 single 的条目只提交第一个模型 1 张，标记为 batch 的条目按
// 「模型 × 张数」生成候选。候选沿用原占位节点为批次根节点，其余作为子节点，
// 批准后仍由现有批量执行器并发提交、逐条回写。
func (s *Service) updateCloudAgentImageModelsBatchApproval(repo *repository.Repository, run *model.CloudAgentExecution, state *cloudAgentRuntime, settings CloudAgentMediaSettings) error {
	previous := state.MediaBatch
	call := state.Approval.Call
	if previous == nil || previous.ID != state.Approval.ID || previous.CallID != call.ID || previous.Phase != cloudAgentMediaBatchPhaseApproval {
		return creationConflict("批量生成审批不存在或已过期")
	}
	if previous.Mode != "image" {
		return BadAuthRequest("多模型候选仅支持图片批量生成")
	}
	source := cloudAgentMediaBatchSourceItems(previous)
	if len(source) == 0 {
		return creationConflict("批量生成审批条目已变化")
	}
	if len(settings.ImageModels) == 0 || len(settings.ImageModels) > cloudAgentImageModelsMaxModels {
		return BadAuthRequest(fmt.Sprintf("一次最多选择 %d 个模型", cloudAgentImageModelsMaxModels))
	}
	perItem := 0
	seenModels := map[string]bool{}
	for index := range settings.ImageModels {
		model := settings.ImageModels[index]
		if strings.TrimSpace(model.LogicalModelID) == "" && (strings.TrimSpace(model.ChannelID) == "" || strings.TrimSpace(model.ChannelModelKey) == "") {
			return BadAuthRequest(fmt.Sprintf("第 %d 个模型缺少有效的模型选择", index+1))
		}
		selectionKey := model.LogicalModelID + "\x00" + model.ChannelID + "\x00" + model.ChannelModelKey
		if seenModels[selectionKey] {
			return BadAuthRequest("同一模型不能重复选择，请合并生成数量")
		}
		seenModels[selectionKey] = true
		if model.Count < 1 || model.Count > cloudAgentImageModelsMaxPerModel {
			return BadAuthRequest(fmt.Sprintf("每个模型可生成 1 到 %d 张", cloudAgentImageModelsMaxPerModel))
		}
		perItem += model.Count
	}
	if perItem > cloudAgentImageModelsMaxTotal {
		return BadAuthRequest(fmt.Sprintf("每个资产最多生成 %d 张，请减少模型或张数", cloudAgentImageModelsMaxTotal))
	}
	modes, err := cloudAgentMediaBatchItemModes(source, settings.BatchItems)
	if err != nil {
		return err
	}
	batch := *previous
	batch.SourceItems = source
	batch.Items = make([]cloudAgentMediaBatchItem, 0, len(source)*perItem)
	resourceIDs := []string{}
	resourceSeen := map[string]bool{}
	groupAmounts := map[string]int64{}
	modelNames := []string{}
	modelNameSeen := map[string]bool{}
	modelLabels := make([]string, len(settings.ImageModels))
	var total int64
	expandedCount := 0
	for sourceIndex, item := range source {
		var base cloudAgentMediaArgs
		if err := json.Unmarshal([]byte(item.Arguments), &base); err != nil {
			return err
		}
		if base.Mode != "image" {
			return BadAuthRequest("多模型候选仅支持图片批量生成")
		}
		mode := modes[item.NodeID]
		modelCounts := make([]int, len(settings.ImageModels))
		for index := range settings.ImageModels {
			if mode == "single" {
				if index == 0 {
					modelCounts[index] = 1
				}
				continue
			}
			modelCounts[index] = settings.ImageModels[index].Count
		}
		groupStart := len(batch.Items)
		childIDs := []string{}
		var groupAmount int64
		for modelIndex, model := range settings.ImageModels {
			count := modelCounts[modelIndex]
			if count == 0 {
				continue
			}
			for imageIndex := 0; imageIndex < count; imageIndex++ {
				expandedCount++
				if expandedCount > cloudAgentMediaBatchMaxExpandedItems {
					return BadAuthRequest(fmt.Sprintf("候选总数超过 %d 张，请减少模型、张数或拆批", cloudAgentMediaBatchMaxExpandedItems))
				}
				nodeID := item.NodeID
				if modelIndex > 0 || imageIndex > 0 {
					nodeID = cloudAgentID(run.UserID, fmt.Sprintf("%s:media-node:%s:item:%d:model:%d:image:%d", run.ID, call.ID, sourceIndex, modelIndex, imageIndex))
				}
				itemArgs := base
				// 用户编辑的共享规格优先；每个模型再用自己适配过的画幅/清晰度覆盖，
				// 避免像素与比例两种画幅表达混用。
				itemArgs.Size, itemArgs.Quality, itemArgs.ImageResolution = settings.Size, settings.Quality, settings.ImageResolution
				itemArgs.ImageParameters = cloudAgentImageParametersWithSingleCount(settings.ImageParameters)
				if model.Size != nil {
					itemArgs.Size = *model.Size
				}
				if model.ImageResolution != nil {
					itemArgs.ImageResolution = *model.ImageResolution
				}
				if model.Quality != nil {
					itemArgs.Quality = *model.Quality
				}
				if model.ImageParameters != nil {
					itemArgs.ImageParameters = cloudAgentImageParametersWithSingleCount(*model.ImageParameters)
				}
				itemArgs.LogicalModelID, itemArgs.ChannelID, itemArgs.ChannelModelKey = model.LogicalModelID, model.ChannelID, model.ChannelModelKey
				itemArgs.NodeID, itemArgs.ConfigurationChange = nodeID, nil
				itemCall, err := cloudAgentMediaBatchItemCall(call.ID, len(batch.Items), itemArgs)
				if err != nil {
					return err
				}
				// 保留审批状态：用户点选的模型与规格不能被 Agent 的配置继承规则覆盖。
				req, plan, err := s.prepareCloudAgentMedia(run, state, itemCall)
				if err != nil {
					return err
				}
				task, preparation, err := s.prepareCloudAgentEditedMedia(run, state, &req, plan)
				if err != nil {
					return err
				}
				resolvedHash, err := cloudAgentResolvedMediaHash(task)
				if err != nil {
					return err
				}
				specHash, err := cloudAgentResolvedMediaSpecHash(task)
				if err != nil {
					return err
				}
				modelName, err := s.cloudAgentMediaModelName(plan.Args)
				if err != nil {
					return err
				}
				if !modelNameSeen[modelName] {
					modelNameSeen[modelName] = true
					modelNames = append(modelNames, modelName)
				}
				if imageIndex == 0 {
					modelLabels[modelIndex] = modelName
				}
				title := item.Title
				if title == "" {
					title = base.Title
				}
				if modelIndex > 0 {
					title = truncateRunes(title+" · "+modelName, 240)
				}
				if imageIndex > 0 {
					title = truncateRunes(fmt.Sprintf("%s · %d", title, imageIndex+1), 240)
				}
				stored := plan.Args
				stored.Prompt, stored.SnapshotHash, stored.ConfigurationChange = itemArgs.Prompt, "", nil
				stored.Title = title
				rawItem, err := json.Marshal(stored)
				if err != nil {
					return err
				}
				entry := cloudAgentMediaBatchItem{
					NodeID: nodeID, Title: title, AssetCategory: item.AssetCategory, Arguments: string(rawItem),
					ResolvedHash: resolvedHash, SpecHash: specHash, Status: cloudAgentMediaBatchItemPending,
				}
				if modelIndex > 0 || imageIndex > 0 {
					entry.GroupRootID = item.NodeID
					childIDs = append(childIDs, nodeID)
				}
				if preparation.Order != nil {
					entry.Amount = preparation.Order.AmountMicrocredits
				}
				entry.ResourceIDs = cloudAgentMediaBatchResourceIDs(req.Input)
				for _, id := range entry.ResourceIDs {
					if !resourceSeen[id] {
						resourceSeen[id] = true
						resourceIDs = append(resourceIDs, id)
					}
				}
				groupAmount += entry.Amount
				total += entry.Amount
				batch.Items = append(batch.Items, entry)
			}
		}
		if len(childIDs) > 0 {
			batch.Items[groupStart].GroupChildIDs = childIDs
		}
		groupAmounts[item.NodeID] = groupAmount
	}
	budget := state.Request.Budget
	if budget.MaxGenerationTasks > 0 && state.Generations+len(batch.Items) > budget.MaxGenerationTasks {
		return BadAuthRequest(fmt.Sprintf("候选共 %d 张，超过本轮生成次数预算，请减少候选或调高预算", len(batch.Items)))
	}
	orders, err := repo.BillingOrdersByTaskIDs(run.UserID, state.TaskIDs)
	if err != nil {
		return err
	}
	remaining := int64(math.Floor(budget.MaxCredits * float64(CreditScale)))
	for _, order := range orders {
		remaining -= order.AmountMicrocredits
	}
	if total > remaining {
		return BadAuthRequest(fmt.Sprintf("候选预计 %s，超过本轮剩余积分预算 %s，请减少候选", cloudAgentCreditsLabel(total), cloudAgentCreditsLabel(remaining)))
	}
	batch.ModelName = strings.Join(modelNames, "、")
	batch.CapMicrocredits = total * int64(1+batch.MaxRetries)
	if raw, err := json.Marshal(batch); err != nil {
		return err
	} else if len(raw) > cloudAgentMediaBatchStateLimit {
		return BadAuthRequest("批量生成审批内容过长，请减少候选或拆批")
	}
	args, err := decodeCloudAgentMediaBatchArgs(call.Function.Arguments)
	if err != nil {
		return err
	}
	// 审批调用保留「第一个模型 + 共享规格」，其余模型与逐条方式只存在于内部拆单计划里。
	args.LogicalModelID, args.ChannelID, args.ChannelModelKey = settings.ImageModels[0].LogicalModelID, settings.ImageModels[0].ChannelID, settings.ImageModels[0].ChannelModelKey
	args.Size, args.Quality, args.ImageResolution, args.ImageParameters = settings.Size, settings.Quality, settings.ImageResolution, settings.ImageParameters
	raw, err := json.Marshal(args)
	if err != nil {
		return err
	}
	call.Function.Arguments = string(raw)
	if err := repo.ReplaceCloudAgentResourceLeases(run.UserID, run.ID, state.Approval.ID, resourceIDs, time.Now().UTC().Add(cloudAgentMediaBatchLeaseLifetime)); err != nil {
		return err
	}
	state.MediaBatch = &batch
	state.Calls[state.CallIndex] = call
	state.Approval.Call = call
	state.Approval.CallHash = cloudAgentApprovalCallHash(call)
	state.Approval.ModelName = batch.ModelName + fmt.Sprintf("（%d 张）", len(batch.Items))
	state.Approval.Prepared = nil
	state.Approval.Preview = cloudAgentImageModelsBatchApprovalPreview(&batch, source, modes, groupAmounts, settings.ImageModels, modelLabels, modelNames, total)
	return nil
}

// cloudAgentMediaBatchItemModes 校验逐条生成方式；未提供时沿用旧行为：全部按候选生成。
func cloudAgentMediaBatchItemModes(source []cloudAgentMediaBatchItem, values []CloudAgentBatchItemMode) (map[string]string, error) {
	modes := map[string]string{}
	if len(values) == 0 {
		for _, item := range source {
			modes[item.NodeID] = "batch"
		}
		return modes, nil
	}
	if len(values) != len(source) {
		return nil, BadAuthRequest("请为每个批次条目标记生成方式")
	}
	for _, value := range values {
		if strings.TrimSpace(value.NodeID) == "" {
			return nil, BadAuthRequest("批次条目的生成方式缺少节点")
		}
		if value.Mode != "single" && value.Mode != "batch" {
			return nil, BadAuthRequest("生成方式只能是单张或多模型候选")
		}
		if _, exists := modes[value.NodeID]; exists {
			return nil, BadAuthRequest("批次条目的生成方式不能重复")
		}
		modes[value.NodeID] = value.Mode
	}
	for _, item := range source {
		if _, exists := modes[item.NodeID]; !exists {
			return nil, BadAuthRequest("批次条目的生成方式不完整")
		}
	}
	return modes, nil
}

func cloudAgentImageModelsBatchApprovalPreview(batch *cloudAgentMediaBatch, source []cloudAgentMediaBatchItem, modes map[string]string, groupAmounts map[string]int64, models []CloudAgentImageModelSetting, modelLabels, modelNames []string, total int64) cloudAgentApprovalPreview {
	descriptor, _ := cloudAgentNodeCapabilityForGenerationMode(batch.Mode)
	batchCount, singleCount, totalCandidates := 0, 0, 0
	perItem := 0
	for _, model := range models {
		perItem += model.Count
	}
	items := make([]cloudAgentApprovalPreviewItem, 0, len(source))
	for _, item := range source {
		mode := modes[item.NodeID]
		if mode == "batch" {
			batchCount++
			totalCandidates += perItem
		} else {
			singleCount++
			totalCandidates++
		}
		details := []string{fmt.Sprintf("预计：%s", cloudAgentCreditsLabel(groupAmounts[item.NodeID]))}
		if mode == "batch" {
			details = append(details, "生成方式：多模型候选")
			parts := make([]string, 0, len(modelLabels))
			for index, name := range modelLabels {
				count := 1
				if index < len(models) {
					count = models[index].Count
				}
				parts = append(parts, fmt.Sprintf("%s × %d", name, count))
			}
			details = append(details, "候选："+strings.Join(parts, "、"))
		} else {
			modelLabel := "默认模型"
			if len(modelLabels) > 0 && modelLabels[0] != "" {
				modelLabel = modelLabels[0]
			}
			details = append(details, "生成方式：单张", "模型："+modelLabel)
		}
		var promptHint struct {
			Prompt string `json:"prompt"`
		}
		_ = json.Unmarshal([]byte(item.Arguments), &promptHint)
		items = append(items, cloudAgentApprovalPreviewItem{
			Operation: "generate_media_item", NodeID: item.NodeID, NodeTitle: truncateRunes(item.Title, 120),
			NodeType: descriptor.Type, NodeTypeLabel: descriptor.Label, AssetCategory: item.AssetCategory, BatchMode: mode,
			Details: details, Summary: truncateRunes(strings.Join(strings.Fields(promptHint.Prompt), " "), 90),
		})
	}
	description := fmt.Sprintf("一次批准 %d 个%s：其中 %d 项按多模型候选生成（每项 %d 张），%d 项单张；模型 %s；预计共 %d 张、%s，并发 %d",
		len(source), descriptor.Label, batchCount, perItem, singleCount, strings.Join(modelNames, "、"), totalCandidates, cloudAgentCreditsLabel(total), batch.Concurrency)
	if batch.MaxRetries > 0 {
		description += fmt.Sprintf("；每条最多重试 %d 次，本批总额上限 %s", batch.MaxRetries, cloudAgentCreditsLabel(batch.CapMicrocredits))
	}
	description += "。草稿节点已建好，批准后才提交收费任务，结果逐条回写画布。"
	return cloudAgentApprovalPreview{
		Kind: "media_batch", Title: fmt.Sprintf("确认批量生成 %d 个%s", len(source), descriptor.Label),
		Description: description, Items: items,
	}
}

func replaceCloudAgentPreparedLeases(repo *repository.Repository, userID, runID, approvalID string, prepared *cloudAgentPreparedMedia) error {
	ids := make([]string, 0, len(prepared.ResourceSignatures))
	for id := range prepared.ResourceSignatures {
		ids = append(ids, id)
	}
	return repo.ReplaceCloudAgentResourceLeases(userID, runID, approvalID, ids, prepared.Quote.ExpiresAt)
}

// cloudAgentImageTierSelectorConsumed 识别画布尺寸选择器的档位约定：未声明质量参数的
// 比例/预设模型用 quality=1K/1.5K/2K/4K 选择像素预设，任务准入换算尺寸后会清空 quality。
// 只用于用户编辑审批：选择器只展示模型已配置的档位，换算结果随报价一起固定。
func cloudAgentImageTierSelectorConsumed(requested, resolvedInput map[string]any) bool {
	if stringValue(resolvedInput["mode"]) != "image" || declaredImageResolutionTier(stringValue(requested["quality"])) == "" {
		return false
	}
	options, _ := resolvedInput["capabilityOptions"].(map[string]any)
	config, _ := resolvedInput["config"].(map[string]any)
	if _, declared := options["quality"]; declared {
		return false
	}
	return strings.TrimSpace(stringValue(config["quality"])) == ""
}

func validateCloudAgentResolvedMediaOptions(requested, resolvedInput map[string]any) error {
	resolvedOptions, _ := resolvedInput["capabilityOptions"].(map[string]any)
	resolvedConfig, _ := resolvedInput["config"].(map[string]any)
	if raw := requested["imageParameters"]; raw != nil {
		var values map[string]any
		if encoded, ok := raw.(string); ok {
			if err := json.Unmarshal([]byte(encoded), &values); err != nil {
				return creationConflict("图片参数格式无效")
			}
		} else {
			values, _ = raw.(map[string]any)
		}
		for name, value := range values {
			if resolvedOptions[name] != value {
				return creationConflict("模型解析后的图片参数与审批内容不同")
			}
		}
	}
	for _, key := range []string{"size", "imageResolution", "videoSeconds", "vquality", "quality", "count", "videoGenerateAudio", "videoWatermark", "videoArkPrivateAssetUpload"} {
		requestedValue := stringValue(requested[key])
		if stringValue(resolvedInput["mode"]) == "image" && (key == "quality" || key == "imageResolution") && inactiveCapabilityOptionValue(key, requestedValue) {
			continue
		}
		// 图片目录保留比例，任务配置保存按预设换算的像素；审批可以提交任一种表达。
		if key == "size" && stringValue(resolvedInput["mode"]) == "image" && requestedValue != "" && strings.EqualFold(requestedValue, stringValue(resolvedConfig[key])) {
			continue
		}
		// 比例按预设换成像素（16:9 → 1824x1024）是同一个画幅，不是改了规格；审批卡展示的就是
		// 解析后的像素值。反方向（像素换回比例）会丢掉像素档位，仍按不一致处理。
		if key == "size" && (cloudAgentMediaSizeSameFrame(requestedValue, stringValue(resolvedOptions[key])) || cloudAgentMediaSizeSameFrame(requestedValue, stringValue(resolvedConfig[key]))) {
			continue
		}
		// 固定规格视频用分辨率标签表达画幅，准入会移除独立 size；仅当标签与原画幅一致时视为等价。
		if key == "size" && stringValue(resolvedInput["mode"]) == "video" && stringValue(resolvedOptions[key]) == "" && stringValue(resolvedConfig[key]) == "" {
			requestedRatio, requestedOK := cloudAgentMediaFrameRatio(requestedValue)
			resolvedRatio, resolvedOK := dramaResolutionLabelRatio(firstNonEmpty(stringValue(resolvedOptions["vquality"]), stringValue(resolvedConfig["vquality"])))
			if requestedOK && resolvedOK && math.Abs(requestedRatio-resolvedRatio)/resolvedRatio <= cloudAgentMediaSizeFrameTolerance {
				continue
			}
		}
		if key == "quality" && requestedValue != "" {
			if _, declared := resolvedOptions[key]; !declared {
				if strings.EqualFold(requestedValue, stringValue(resolvedOptions["imageResolution"])) {
					// 任务准入已把旧 quality 档位解析为图片分辨率，不能再次与空 quality 比较。
					continue
				}
				return cloudAgentMediaSpecMismatch(key, requestedValue, "", "所选图片模型未声明质量参数，请使用模型声明的图片分辨率或质量选项")
			}
		}
		resolved := stringValue(resolvedOptions[key])
		if resolved == "" {
			resolved = stringValue(resolvedConfig[key])
		}
		if requestedValue != "" && !strings.EqualFold(requestedValue, resolved) {
			return cloudAgentMediaSpecMismatch(key, requestedValue, resolved, "")
		}
	}
	return nil
}

// cloudAgentMediaSizeFrameTolerance 是比例与像素写法视为同一画幅的宽高比相对误差。
// 预设像素按 16/32 取整（16:9 → 1824x1024 约差 0.2%）；常见比例之间至少差 6%。
const cloudAgentMediaSizeFrameTolerance = 0.02

// cloudAgentMediaSizeSameFrame 判断申请的比例是否被换算成了同一画幅的像素尺寸。
// 只认"比例 → 像素"：两边都是比例或都是像素时不放行，那是真的换了规格。
func cloudAgentMediaSizeSameFrame(requested, resolved string) bool {
	requested, resolved = strings.TrimSpace(requested), strings.TrimSpace(resolved)
	if requested == "" || resolved == "" || !strings.Contains(requested, ":") || strings.Contains(resolved, ":") {
		return false
	}
	left, leftOK := cloudAgentMediaFrameRatio(requested)
	right, rightOK := cloudAgentMediaFrameRatio(resolved)
	return leftOK && rightOK && math.Abs(left-right)/right <= cloudAgentMediaSizeFrameTolerance
}

// cloudAgentMediaFrameRatio 解析 "16:9" 或 "1824x1024" 的宽高比；auto 等非尺寸值返回 false。
func cloudAgentMediaFrameRatio(value string) (float64, bool) {
	value = strings.ToLower(strings.ReplaceAll(value, "×", "x"))
	separator := "x"
	if strings.Contains(value, ":") {
		separator = ":"
	}
	left, right, found := strings.Cut(value, separator)
	if !found {
		return 0, false
	}
	width, widthErr := strconv.ParseFloat(strings.TrimSpace(left), 64)
	height, heightErr := strconv.ParseFloat(strings.TrimSpace(right), 64)
	if widthErr != nil || heightErr != nil || width <= 0 || height <= 0 {
		return 0, false
	}
	return width / height, true
}

// cloudAgentMediaSpecArgument 把任务配置键映射回 generate_media 参数名，便于模型和用户定位。
var cloudAgentMediaSpecArgument = map[string]string{"videoSeconds": "durationSeconds", "vquality": "quality"}

var cloudAgentMediaSpecLabel = map[string]string{
	"size": "画幅/尺寸", "imageResolution": "图片分辨率", "quality": "质量", "vquality": "视频清晰度", "videoSeconds": "视频时长",
	"count": "生成数量", "videoGenerateAudio": "同步生成音频", "videoWatermark": "水印", "videoArkPrivateAssetUpload": "参考图同步",
}

// cloudAgentMediaSpecMismatch 说明具体哪一项被模型目录改写：此时还没有提交收费任务，
// 返回参数错误让 Agent 按目录修正后重新申请审批，而不是整轮失败；用户编辑审批时同样能看到原因。
// 仍然拒绝静默替换：用户批准的规格必须与最终提交的一致。
func cloudAgentMediaSpecMismatch(key, requested, resolved, message string) error {
	field := key
	if mapped, ok := cloudAgentMediaSpecArgument[key]; ok {
		field = mapped
	}
	if message == "" {
		label := cloudAgentMediaSpecLabel[key]
		if label == "" {
			label = key
		}
		if resolved == "" {
			message = fmt.Sprintf("所选模型不支持%s「%s」，请去掉该参数或改用 model_list 中该模型声明的取值", label, truncateRunes(requested, 40))
		} else {
			message = fmt.Sprintf("所选模型会把%s「%s」解析为「%s」，与申请的规格不一致；请改用「%s」或 model_list 中该模型声明的其他取值", label, truncateRunes(requested, 40), truncateRunes(resolved, 40), truncateRunes(resolved, 40))
		}
	}
	return cloudAgentFieldError(field, "invalid_value", message)
}
