package app

import (
	"encoding/json"
	"testing"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func TestCloudAgentMergePlanUsesOrderedOwnedVideos(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	canvas := &model.CanvasProject{ID: "merge-canvas", UserID: "user", PayloadJSON: `{"nodes":[{"id":"a","type":"video","title":"A","metadata":{"storageKey":"resource:ra"}},{"id":"b","type":"video","title":"B","metadata":{"storageKey":"resource:rb"}}],"connections":[]}`}
	for _, item := range []any{canvas, &model.Resource{ID: "ra", UserID: "user", Status: model.ResourceStatusReady, MimeType: "video/mp4", Width: 1280, Height: 720, DurationMs: 2000}, &model.Resource{ID: "rb", UserID: "user", Status: model.ResourceStatusReady, MimeType: "video/mp4", Width: 720, Height: 1280, DurationMs: 3000}} {
		if err := db.Create(item).Error; err != nil {
			t.Fatal(err)
		}
	}
	doc, err := creationDocument(canvas.PayloadJSON)
	if err != nil {
		t.Fatal(err)
	}
	args, _ := json.Marshal(cloudAgentMergeArgs{SnapshotHash: cloudAgentCanvasHash(doc), VideoNodeIDs: []string{"b", "a"}, NodeID: "result"})
	call := cloudAgentCall{}
	call.Function.Arguments = string(args)
	_, timeline, _, err := cloudAgentMergePlan(s.repo, "user", canvas.ID, call)
	if err != nil {
		t.Fatal(err)
	}
	if len(timeline.Clips) != 2 || timeline.Clips[0].DirectMedia.StorageKey != "resource:rb" || timeline.Clips[1].StartMs != 3000 || timeline.DurationMs != 5000 || timeline.Width != 720 || timeline.Height != 1280 {
		t.Fatalf("incorrect ordered timeline: %+v", timeline)
	}
	if _, _, _, err := cloudAgentMergePlan(s.repo, "other-user", canvas.ID, call); err == nil {
		t.Fatal("other user must not access videos")
	}
	args, _ = json.Marshal(cloudAgentMergeArgs{SnapshotHash: "stale", VideoNodeIDs: []string{"b", "a"}, NodeID: "result"})
	call.Function.Arguments = string(args)
	if _, _, _, err := cloudAgentMergePlan(s.repo, "user", canvas.ID, call); err == nil {
		t.Fatal("stale snapshot must be rejected")
	}
}

func TestCloudAgentMergeQueuesOnceAndAddsResult(t *testing.T) {
	s, db, mediaArgs := agentMediaFixture(t)
	canvas, err := s.repo.CanvasProjectForUser("user", "agent-canvas")
	if err != nil {
		t.Fatal(err)
	}
	doc, _ := creationDocument(canvas.PayloadJSON)
	nodes := creationMaps(doc["nodes"])
	for _, id := range []string{"a", "b"} {
		if err := db.Create(&model.Resource{ID: "res-" + id, UserID: "user", Status: model.ResourceStatusReady, MimeType: "video/mp4", Width: 1280, Height: 720, DurationMs: 2000}).Error; err != nil {
			t.Fatal(err)
		}
		nodes = append(nodes, map[string]any{"id": id, "type": "video", "title": id, "metadata": map[string]any{"storageKey": "resource:res-" + id}})
	}
	doc["nodes"] = nodes
	rawDoc, _ := json.Marshal(doc)
	if err := db.Model(&model.CanvasProject{}).Where("id = ?", canvas.ID).Update("payload_json", string(rawDoc)).Error; err != nil {
		t.Fatal(err)
	}
	run, state := agentMediaRun(t, s, mediaArgs, "auto")
	call := cloudAgentCall{ID: "merge-call"}
	call.Function.Name = "canvas_merge_videos"
	rawArgs, _ := json.Marshal(cloudAgentMergeArgs{SnapshotHash: cloudAgentCanvasHash(doc), VideoNodeIDs: []string{"b", "a"}, NodeID: "joined", Title: "成片"})
	call.Function.Arguments = string(rawArgs)
	state.Calls = []cloudAgentCall{call}
	if err := s.repo.MutateCloudAgent("user", run.ID, run.Revision, func(current *model.CloudAgentExecution, _ *repository.Repository) error {
		return cloudAgentSave(current, &state)
	}); err != nil {
		t.Fatal(err)
	}
	run, _ = s.repo.CloudAgent("user", run.ID)
	if err := s.advanceCloudAgentTool(run, &state); err != nil {
		t.Fatal(err)
	}
	if state.MergeTaskID == "" {
		t.Fatal("render task not queued")
	}
	taskID := state.MergeTaskID
	run, _ = s.repo.CloudAgent("user", run.ID)
	if err := s.advanceCloudAgentTool(run, &state); err != nil || state.MergeTaskID != taskID {
		t.Fatalf("pending task was resubmitted: %v", err)
	}
	if err := db.Create(&model.Resource{ID: "merged-res", UserID: "user", Status: model.ResourceStatusReady, MimeType: "video/mp4", Width: 1280, Height: 720, DurationMs: 4000}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.Task{}).Where("id = ?", taskID).Updates(map[string]any{"status": model.TaskStatusSucceeded, "result_json": `{"resourceId":"merged-res"}`}).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.settleCloudAgentMergeVideos("user", run.ID); err != nil {
		t.Fatal(err)
	}
	run, _ = s.repo.CloudAgent("user", run.ID)
	state, _ = cloudAgentDecode(run)
	canvas, _ = s.repo.CanvasProjectForUser("user", canvas.ID)
	doc, _ = creationDocument(canvas.PayloadJSON)
	joined := cloudAgentNodeByID(creationMaps(doc["nodes"]), "joined")
	if joined == nil || joined["metadata"].(map[string]any)["storageKey"] != "resource:merged-res" || state.MergeTaskID != "" {
		t.Fatalf("result missing: %#v", joined)
	}
}
