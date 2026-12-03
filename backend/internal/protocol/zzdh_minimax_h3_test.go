package protocol

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestZZDHMinimaxH3Requests(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "plugin-packages", "zzdh-minimax-h3", "manifest.json"))
	if err != nil { t.Fatal(err) }
	adapters, err := LoadInstalledProviders(data, nil)
	if err != nil { t.Fatal(err) }
	if len(adapters) != 2 { t.Fatalf("got %d adapters", len(adapters)) }
	for _, tc := range []struct{ adapter int; request GenerationRequest; path, resolution string }{
		{0, GenerationRequest{Model: "minimax-h3-image", Prompt: "test", Resolution: "4k", AspectRatio: "1:1", ImageCount: 1, Images: []MediaReference{{URL: "https://example.com/image.png"}}}, "/v8/images/generations", "4k"},
		{1, GenerationRequest{Model: "zzdh-Minimax-h3-fast", Prompt: "test", Duration: 5, Resolution: "608p", AspectRatio: "9:16", Images: []MediaReference{{URL: "https://example.com/image.png", Role: "reference_image"}}}, "/v8/videos/generations", "608p"},
	} {
		spec, err := adapters[tc.adapter].BuildCreate(context.Background(), RequestContext{Request: tc.request})
		if err != nil { t.Fatal(err) }
		body := manifestTestBody(t, spec)
		if spec.Path != tc.path || !spec.OriginPath || body["resolution"] != tc.resolution { t.Fatalf("path=%s origin=%v body=%+v", spec.Path, spec.OriginPath, body) }
		images, ok := body["reference_images"].([]any)
		if !ok || len(images) != 1 { t.Fatalf("reference_images=%+v", body["reference_images"]) }
		image := images[0].(map[string]any)
		if image["url"] != "https://example.com/image.png" { t.Fatalf("image=%+v", image) }
		if tc.adapter == 1 && image["role"] != "reference_image" { t.Fatalf("image role=%+v", image) }
	}
	created, err := adapters[0].ParseCreate(context.Background(), []byte(`{"data":[{"url":"https://example.com/image.png","b64_json":"","revised_prompt":""}],"created":1700000000}`))
	if err != nil || created.Status != StatusSucceeded || created.Result == nil || len(created.Result.Images) != 1 || created.Result.Images[0].URL != "https://example.com/image.png" {
		t.Fatalf("image create=%+v err=%v", created, err)
	}
	result, err := adapters[1].ParsePoll(context.Background(), PollContext{TaskID: "task-1"}, []byte(`{"code":"success","data":{"status":"SUCCESS","url":"https://example.com/video.mp4"}}`))
	if err != nil || result.Status != StatusSucceeded || result.Result == nil || len(result.Result.Videos) != 1 || result.Result.Videos[0].URL != "https://example.com/video.mp4" {
		t.Fatalf("poll=%+v err=%v", result, err)
	}
}
