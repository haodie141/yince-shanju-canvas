package app

import (
	"context"
	"strings"
	"testing"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

// seedSecondAgentImageLogicalModel 复制同一个渠道模型的第二个逻辑模型，
// 用于验证批量审批按多个模型展开候选。
func seedSecondAgentImageLogicalModel(t *testing.T, s *Service, db *gorm.DB) model.LogicalModel {
	t.Helper()
	var first model.LogicalModel
	if err := db.First(&first, "id = ?", "agent-sunburst").Error; err != nil {
		t.Fatal(err)
	}
	var revision model.LogicalModelRevision
	if err := db.First(&revision, "id = ?", first.ActiveRevisionID).Error; err != nil {
		t.Fatal(err)
	}
	second := model.LogicalModel{ID: "agent-sunburst-2", Code: "agent-sunburst-2", Name: "Sunburst 2", Capability: "image", Enabled: true, ActiveRevisionID: "agent-sunburst-2-revision", PricePolicy: "channel", BillingMode: "fixed_request"}
	revision2 := model.LogicalModelRevision{ID: second.ActiveRevisionID, LogicalModelID: second.ID, Version: 1, CapabilitySpecJSON: revision.CapabilitySpecJSON, DefaultOptionsJSON: "{}"}
	route := model.LogicalModelRoute{ID: "agent-sunburst-2-route", LogicalModelRevisionID: revision2.ID, ChannelModelID: "agent-image-cm", Enabled: true, Weight: 1}
	for _, row := range []any{&second, &revision2, &route} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	s.invalidateRouteCatalog()
	return second
}

func TestCloudAgentImageModelsBatchExpandsPerItemModes(t *testing.T) {
	s, db := agentMediaBatchFixture(t,
		map[string]any{"id": "char-1", "type": "image", "title": "角色-陈驰-定妆全身 A", "position": map[string]any{"x": 1500, "y": 10}, "width": 340, "height": 240, "metadata": map[string]any{"status": "idle", "composerContent": "角色三视图提示词", "assetCategory": "character"}},
		map[string]any{"id": "scene-1", "type": "image", "title": "场景-码头黄昏", "position": map[string]any{"x": 1500, "y": 300}, "width": 340, "height": 240, "metadata": map[string]any{"status": "idle", "composerContent": "码头黄昏场景提示词", "assetCategory": "environment"}},
	)
	seedAgentLogicalImageModel(t, s, db)
	seedSecondAgentImageLogicalModel(t, s, db)
	args := map[string]any{
		"mode": "image", "logicalModelId": "agent-sunburst", "size": "16:9", "quality": "high", "imageResolution": "2k",
		"concurrency": 2, "maxRetriesPerItem": 0,
		"items": []map[string]any{{"nodeId": "char-1"}, {"nodeId": "scene-1"}},
	}
	run, state := agentMediaBatchRun(t, s, args, 6)
	if err := s.advanceCloudAgentTool(run, &state); err != nil {
		t.Fatal(err)
	}
	run, state = agentMediaBatchState(t, s, run.ID)
	if state.Approval == nil {
		t.Fatalf("image batch should wait for approval: %s", run.Status)
	}
	size, quality, resolution := "16:9", "high", "2k"
	settings := CloudAgentMediaSettings{
		Size: size, Quality: quality, ImageResolution: resolution,
		ImageModels: []CloudAgentImageModelSetting{
			{LogicalModelID: "agent-sunburst", Count: 2, Size: &size, Quality: &quality, ImageResolution: &resolution},
			{LogicalModelID: "agent-sunburst-2", Count: 1, Size: &size, Quality: &quality, ImageResolution: &resolution},
		},
		BatchItems: []CloudAgentBatchItemMode{{NodeID: "char-1", Mode: "batch"}, {NodeID: "scene-1", Mode: "single"}},
	}
	if err := s.DecideCloudAgentApproval("user", run.ID, state.Approval.ID, "approve", "", &settings); err != nil {
		t.Fatal(err)
	}
	_, state = agentMediaBatchState(t, s, run.ID)
	batch := state.MediaBatch
	if batch == nil || len(batch.Items) != 4 {
		t.Fatalf("expected 3 candidates for the character and 1 single scene, got %#v", batch)
	}
	if len(batch.SourceItems) != 2 {
		t.Fatalf("source items must be preserved for re-editing: %#v", batch.SourceItems)
	}
	if batch.Items[0].NodeID != "char-1" || batch.Items[0].GroupRootID != "" || len(batch.Items[0].GroupChildIDs) != 2 {
		t.Fatalf("character root group wrong: %#v", batch.Items[0])
	}
	if batch.Items[1].GroupRootID != "char-1" || !strings.Contains(batch.Items[1].Title, "· 2") {
		t.Fatalf("second candidate of the first model not grouped under the placeholder: %#v", batch.Items[1])
	}
	if batch.Items[2].GroupRootID != "char-1" || !strings.Contains(batch.Items[2].Title, "Sunburst 2") {
		t.Fatalf("second model candidate not grouped under the placeholder: %#v", batch.Items[2])
	}
	if batch.Items[3].NodeID != "scene-1" || batch.Items[3].GroupRootID != "" || len(batch.Items[3].GroupChildIDs) != 0 {
		t.Fatalf("single item must stay one task: %#v", batch.Items[3])
	}
	if state.Approval == nil || len(state.Approval.Preview.Items) != 2 {
		t.Fatalf("approval preview should list source items: %#v", state.Approval)
	}
	if state.Approval.Preview.Items[0].BatchMode != "batch" || state.Approval.Preview.Items[0].AssetCategory != "character" {
		t.Fatalf("character preview mode lost: %#v", state.Approval.Preview.Items[0])
	}
	if state.Approval.Preview.Items[1].BatchMode != "single" || state.Approval.Preview.Items[1].AssetCategory != "environment" {
		t.Fatalf("scene preview mode lost: %#v", state.Approval.Preview.Items[1])
	}
	// 批准后由批量执行器提交，候选子节点必须落在根节点右侧，而不是画布最右侧。
	for step := 0; step < 2; step++ {
		if _, err := s.stepCloudAgentMediaBatch(context.Background(), "user", run.ID); err != nil {
			t.Fatal(err)
		}
	}
	root := agentCanvasNode(t, s, "char-1")
	if meta, _ := root["metadata"].(map[string]any); meta["imageBatchExpanded"] != true {
		t.Fatalf("batch root should start expanded: %#v", meta)
	}
	child := agentCanvasNode(t, s, batch.Items[1].NodeID)
	if child == nil {
		t.Fatalf("candidate child node was not created: %s", batch.Items[1].NodeID)
	}
	position, _ := child["position"].(map[string]any)
	x, _ := position["x"].(float64)
	y, _ := position["y"].(float64)
	if x < 1900 || x > 2100 || y < 0 || y > 200 {
		t.Fatalf("candidate child should sit beside the root, got x=%v y=%v", x, y)
	}
}
