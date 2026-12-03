package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

type cloudAgentMergeArgs struct {
	SnapshotHash string   `json:"snapshotHash"`
	VideoNodeIDs []string `json:"videoNodeIds"`
	NodeID       string   `json:"nodeId"`
	Title        string   `json:"title"`
}

func cloudAgentMergePlan(repo *repository.Repository, userID, canvasID string, call cloudAgentCall) (cloudAgentMergeArgs, renderProject, []string, error) {
	var args cloudAgentMergeArgs
	var timeline renderProject
	if err := decodeCloudAgentJSONObject(call.Function.Arguments, &args); err != nil {
		return args, timeline, nil, cloudAgentJSONArgumentError(err)
	}
	if args.SnapshotHash == "" || len(args.VideoNodeIDs) < 2 || len(args.VideoNodeIDs) > 20 {
		return args, timeline, nil, BadAuthRequest("请先读取画布，按顺序提供 2 到 20 个视频节点")
	}
	if err := validateCloudAgentID(args.NodeID, "新视频节点 ID", 80); err != nil {
		return args, timeline, nil, err
	}
	canvas, err := repo.CanvasProjectForUser(userID, canvasID)
	if err != nil {
		return args, timeline, nil, err
	}
	doc, err := creationDocument(canvas.PayloadJSON)
	if err != nil {
		return args, timeline, nil, err
	}
	if cloudAgentCanvasHash(doc) != args.SnapshotHash {
		return args, timeline, nil, cloudAgentFieldError("snapshotHash", "stale_snapshot", "画布已变化，请重新读取视频后再拼接")
	}
	nodes, err := creationObjects(doc["nodes"])
	if err != nil {
		return args, timeline, nil, err
	}
	if nodes[args.NodeID] != nil {
		return args, timeline, nil, BadAuthRequest("成片节点 ID 已存在，请使用新 ID")
	}
	visible := true
	timeline = renderProject{Version: 2, Tracks: []renderTrack{{ID: "video", Kind: "video", Visible: &visible}}}
	titles := make([]string, 0, len(args.VideoNodeIDs))
	for index, id := range args.VideoNodeIDs {
		if err := validateCloudAgentID(id, "视频节点 ID", 80); err != nil {
			return args, timeline, nil, err
		}
		node := nodes[id]
		if node == nil || stringValue(node["type"]) != "video" {
			return args, timeline, nil, BadAuthRequest(fmt.Sprintf("第 %d 个视频节点不存在", index+1))
		}
		meta, _ := node["metadata"].(map[string]any)
		key := stringValue(meta["storageKey"])
		if !strings.HasPrefix(key, "resource:") {
			return args, timeline, nil, BadAuthRequest(fmt.Sprintf("第 %d 个视频尚未保存，请等待素材就绪", index+1))
		}
		resourceID := strings.TrimPrefix(key, "resource:")
		resource, err := repo.ResourceForUser(userID, resourceID)
		if err != nil || resource.Status != model.ResourceStatusReady || !strings.HasPrefix(strings.ToLower(resource.MimeType), "video/") || resource.DurationMs <= 0 {
			return args, timeline, nil, BadAuthRequest(fmt.Sprintf("第 %d 个视频不可用或缺少时长信息", index+1))
		}
		if index == 0 && resource.Width > 0 && resource.Height > 0 {
			timeline.Width, timeline.Height = resource.Width-resource.Width%2, resource.Height-resource.Height%2
		}
		clip := renderClip{ID: fmt.Sprintf("clip-%d", index), Kind: "video", TrackID: "video", StartMs: timeline.DurationMs, DurationMs: resource.DurationMs, SourceDurationMs: resource.DurationMs, Volume: 1}
		clip.DirectMedia = &struct {
			ID         string `json:"id"`
			Kind       string `json:"kind"`
			StorageKey string `json:"storageKey"`
		}{resourceID, "video", "resource:" + resourceID}
		timeline.Clips = append(timeline.Clips, clip)
		timeline.DurationMs += resource.DurationMs
		titles = append(titles, firstNonEmpty(stringValue(node["title"]), "未命名视频"))
	}
	args.Title = truncateRunes(strings.TrimSpace(args.Title), 120)
	if args.Title == "" {
		args.Title = "拼接视频"
	}
	return args, timeline, titles, nil
}

func cloudAgentPreviewMergeVideos(repo *repository.Repository, userID, canvasID string, call cloudAgentCall) (cloudAgentApprovalPreview, error) {
	args, _, titles, err := cloudAgentMergePlan(repo, userID, canvasID, call)
	if err != nil {
		return cloudAgentApprovalPreview{}, err
	}
	return cloudAgentApprovalPreview{Kind: "canvas", Title: "拼接视频", Description: "按列出的顺序拼接视频，保留原声，不扣生成积分。", Items: []cloudAgentApprovalPreviewItem{{Operation: "add_node", NodeID: args.NodeID, NodeTitle: args.Title, NodeType: "video", Details: titles, Summary: "创建拼接视频"}}}, nil
}

func cloudAgentMergePlaceholder(*repository.Repository, string, string, cloudAgentCall, RuntimePolicySetting, ...cloudAgentMutationRecorder) (any, error) {
	return nil, BadAuthRequest("视频拼接任务尚未准备")
}

func (s *Service) advanceCloudAgentMergeVideos(run *model.CloudAgentExecution, state *cloudAgentRuntime, call cloudAgentCall) error {
	policy, err := s.RuntimePolicy()
	if err != nil {
		return err
	}
	if state.MergeTaskID == "" {
		_, timeline, _, err := cloudAgentMergePlan(s.repo, run.UserID, state.Request.CanvasID, call)
		if err != nil {
			return s.repo.MutateCloudAgent(run.UserID, run.ID, run.Revision, func(current *model.CloudAgentExecution, _ *repository.Repository) error {
				cloudAgentRecordToolResult(current, state, call, nil, err)
				return cloudAgentSave(current, state)
			})
		}
		task, err := s.CreateTimelineRenderTask(run.UserID, TimelineRenderCreateRequest{ProjectID: state.Request.CanvasID, Timeline: timeline, prepareOnly: true})
		if err != nil {
			return err
		}
		s.storageMu.Lock()
		defer s.storageMu.Unlock()
		err = s.repo.MutateCloudAgent(run.UserID, run.ID, run.Revision, func(current *model.CloudAgentExecution, repo *repository.Repository) error {
			if _, _, _, err := cloudAgentMergePlan(repo, run.UserID, state.Request.CanvasID, call); err != nil {
				cloudAgentRecordToolResult(current, state, call, nil, err)
				return cloudAgentSave(current, state)
			}
			if err := createTaskWithStorageQuotaRepository(repo, task, nil, policy); err != nil {
				var appErr *AppError
				if errors.Is(err, repository.ErrActiveTaskLimit) || errors.As(err, &appErr) {
					if errors.Is(err, repository.ErrActiveTaskLimit) { err = BadAuthRequest("任务队列已满，请等待已有任务完成") }
					cloudAgentRecordToolResult(current, state, call, nil, err)
					return cloudAgentSave(current, state)
				}
				return err
			}
			state.MergeTaskID = task.ID
			state.TaskIDs = append(state.TaskIDs, task.ID)
			state.event(run.ID, "tool_progress", map[string]any{"toolName": call.Function.Name, "taskId": task.ID, "text": "视频正在按顺序拼接"})
			return cloudAgentSave(current, state)
		})
		if err == nil && state.MergeTaskID != "" { s.wakeTaskDispatcher() }
		return err
	}
	task, err := s.repo.TaskForUser(run.UserID, state.MergeTaskID)
	if err != nil {
		return err
	}
	if task.Status == model.TaskStatusQueued || task.Status == model.TaskStatusRunning {
		return nil
	}
	s.storageMu.Lock()
	defer s.storageMu.Unlock()
	return s.repo.MutateCloudAgent(run.UserID, run.ID, run.Revision, func(current *model.CloudAgentExecution, repo *repository.Repository) error {
		var args cloudAgentMergeArgs
		var output timelineRenderResult
		var result any = map[string]any{"taskId": task.ID}
		var toolErr error
		if task.Status != model.TaskStatusSucceeded {
			toolErr = BadAuthRequest("视频拼接未完成，请查看任务记录")
		} else if json.Unmarshal([]byte(call.Function.Arguments), &args) != nil || json.Unmarshal([]byte(task.ResultJSON), &output) != nil || output.ResourceID == "" {
			toolErr = BadAuthRequest("拼接任务结果无效，请查看任务记录")
		} else {
			canvas, readErr := repo.CanvasProjectForUser(run.UserID, state.Request.CanvasID)
			if readErr != nil {
				toolErr = readErr
			} else {
				doc, docErr := creationDocument(canvas.PayloadJSON)
				if docErr != nil {
					return docErr
				}
				resource, resourceErr := repo.ResourceForUser(run.UserID, output.ResourceID)
				if resourceErr != nil || resource.Status != model.ResourceStatusReady || !strings.HasPrefix(resource.MimeType, "video/") {
					toolErr = BadAuthRequest("拼接成片资源不可用")
				} else if cloudAgentNodeByID(creationMaps(doc["nodes"]), args.NodeID) != nil {
					toolErr = BadAuthRequest("目标节点已被占用，成片保留在任务记录中")
				} else {
					before := canvas.PayloadJSON
					x, y := 80.0, 80.0
					for _, node := range creationMaps(doc["nodes"]) {
						position, _ := node["position"].(map[string]any)
						nx, _ := position["x"].(float64)
						width, _ := node["width"].(float64)
						if nx+width+80 > x {
							x = nx + width + 80
						}
					}
					width, height := 720.0, 405.0
					if resource.Width > 0 && resource.Height > 0 {
						height = width * float64(resource.Height) / float64(resource.Width)
					}
					child := creationAddedNode(CreationCanvasOp{ID: args.NodeID, NodeType: "video", Title: truncateRunes(firstNonEmpty(strings.TrimSpace(args.Title), "拼接视频"), 120), X: &x, Y: &y, Width: &width, Height: &height, Metadata: map[string]any{"content": resourceFileURL(resource.ID), "storageKey": "resource:" + resource.ID, "status": "success", "naturalWidth": resource.Width, "naturalHeight": resource.Height}})
					doc["nodes"] = append(creationMaps(doc["nodes"]), child)
					if err := saveCloudAgentDocument(repo, canvas, doc, policy); err != nil {
						return err
					}
					if err := emitCloudAgentCanvasChange(repo, run.ID, state, cloudAgentMutationInput{UserID: run.UserID, CanvasID: canvas.ID, BeforeJSON: before, Operation: call.Function.Name}); err != nil {
						return err
					}
					cloudAgentInvalidateReadCache(state)
					result = map[string]any{"nodeId": args.NodeID, "taskId": task.ID, "summary": "视频已按顺序拼接并添加到画布"}
				}
			}
		}
		state.MergeTaskID = ""
		cloudAgentRecordToolResult(current, state, call, result, toolErr)
		return cloudAgentSave(current, state)
	})
}
