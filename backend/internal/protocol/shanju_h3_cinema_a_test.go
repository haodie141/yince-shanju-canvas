package protocol

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestShanjuCinemaAReferences(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "plugin-packages", "shanju-h3-cinema-a", "manifest.json"))
	if err != nil { t.Fatal(err) }
	adapter, err := LoadInstalledPlugin(data, nil)
	if err != nil { t.Fatal(err) }
	images := make([]MediaReference, 9)
	for i := range images { images[i] = MediaReference{URL: "https://example.com/image.png", Role: "reference_image", Order: i} }
	audios := make([]MediaReference, 3)
	for i := range audios { audios[i] = MediaReference{URL: "https://example.com/audio.wav", Order: i} }
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{Prompt: "test", Duration: 15, Resolution: "768p竖", Images: images, Audios: audios}})
	if err != nil { t.Fatal(err) }
	if spec.Path != "/api/v1/video/cinema-a" || spec.ContentType != "multipart/form-data" { t.Fatalf("unexpected request: %+v", spec) }
	if body := manifestTestBody(t, spec); body["mode"] != "reference" || body["resolution"] != "768p竖" { t.Fatalf("body: %+v", body) }
	counts := map[string]int{}
	for _, file := range spec.Files { counts[file.Name]++ }
	if counts["image"] != 9 || counts["reference_audio"] != 3 { t.Fatalf("files: %+v", counts) }
}
