package protocol

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestShanjuUnifiedVideoRequests(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "plugin-packages", "shanju-h3-unified", "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	adapter, err := LoadInstalledPlugin(data, nil)
	if err != nil {
		t.Fatal(err)
	}
	images := make([]MediaReference, 10)
	for i := range images { images[i] = MediaReference{URL: "https://example.com/image.png", Role: "reference_image", Order: i} }
	audios := make([]MediaReference, 4)
	for i := range audios { audios[i] = MediaReference{URL: "https://example.com/audio.wav", Order: i} }
	for _, tc := range []struct {
		name    string
		request GenerationRequest
		want    map[string]any
		invalid bool
	}{
		{"text cinema", GenerationRequest{Model: "video-cinema-b", Prompt: "test", Duration: 15, Resolution: "768p横"}, map[string]any{"model": "video-cinema-b", "width": float64(1344), "height": float64(768)}, false},
		{"reference images and audio", GenerationRequest{Model: "video-overseas-a", Prompt: "test", Duration: 5, Resolution: "480p横", Images: []MediaReference{{URL: "https://example.com/1.png", Role: "reference_image"}, {URL: "https://example.com/2.png", Role: "reference_image"}}, Audios: []MediaReference{{URL: "https://example.com/a.wav"}}}, map[string]any{"width": float64(864), "height": float64(480)}, false},
		{"overseas first frame", GenerationRequest{Model: "video-overseas-b", Prompt: "test", Duration: 5, Resolution: "480p横", Images: []MediaReference{{URL: "https://example.com/first.png", Role: "first_frame"}}}, map[string]any{"image": "https://example.com/first.png"}, false},
		{"overseas portrait 480", GenerationRequest{Model: "video-overseas-a", Duration: 5, Resolution: "480p竖"}, map[string]any{"width": float64(480), "height": float64(864)}, false},
		{"overseas portrait 768", GenerationRequest{Model: "video-overseas-b", Duration: 5, Resolution: "768p竖"}, map[string]any{"width": float64(768), "height": float64(1344)}, false},
		{"overseas square 480", GenerationRequest{Model: "video-overseas-a", Duration: 5, Resolution: "480p方形"}, map[string]any{"width": float64(480), "height": float64(480)}, false},
		{"overseas square 768", GenerationRequest{Model: "video-overseas-b", Duration: 5, Resolution: "768p方形"}, map[string]any{"width": float64(768), "height": float64(768)}, false},
		{"nine images three audios", GenerationRequest{Model: "video-cinema-b", Prompt: "test", Duration: 15, Resolution: "768p横", Images: images[:9], Audios: audios[:3]}, map[string]any{"duration": float64(15)}, false},
		{"too many references", GenerationRequest{Model: "video-overseas-a", Prompt: "test", Duration: 5, Resolution: "480p横", Images: images}, nil, true},
		{"too many audios", GenerationRequest{Model: "video-overseas-a", Prompt: "test", Duration: 5, Resolution: "480p横", Audios: audios}, nil, true},
		{"cinema references use 15 seconds", GenerationRequest{Model: "video-cinema-b", Prompt: "test", Duration: 15, Resolution: "768p横", Images: []MediaReference{{URL: "https://example.com/1", Role: "reference_image"}, {URL: "https://example.com/2", Role: "reference_image"}}, Audios: []MediaReference{{URL: "https://example.com/a.wav"}}}, map[string]any{"width": float64(1344), "height": float64(768)}, false},
		{"cinema rejects 5 seconds", GenerationRequest{Model: "video-cinema-b", Prompt: "test", Duration: 5, Resolution: "480p横"}, nil, true},
		{"overseas a images and audio 15 seconds", GenerationRequest{Model: "video-overseas-a", Prompt: "test", Duration: 15, Resolution: "768p横", Images: []MediaReference{{URL: "https://example.com/1", Role: "reference_image"}, {URL: "https://example.com/2", Role: "reference_image"}}, Audios: []MediaReference{{URL: "https://example.com/a.wav"}}}, map[string]any{"duration": float64(15), "width": float64(1344), "height": float64(768)}, false},
		{"overseas b audio 15 seconds", GenerationRequest{Model: "video-overseas-b", Prompt: "test", Duration: 15, Resolution: "480p竖", Audios: []MediaReference{{URL: "https://example.com/a.wav"}}}, map[string]any{"duration": float64(15), "width": float64(480), "height": float64(864)}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: tc.request})
			if tc.invalid {
				if err == nil {
					t.Fatal("expected validation error")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if spec.Path != "/v1/video/generations" {
				t.Fatalf("path: %q", spec.Path)
			}
			body := manifestTestBody(t, spec)
			for k, v := range tc.want {
				if body[k] != v {
					t.Fatalf("%s = %#v, want %#v", k, body[k], v)
				}
			}
			if tc.name == "reference images and audio" {
				if len(body["reference_images"].([]any)) != 2 || len(body["reference_audio"].([]any)) != 1 {
					t.Fatalf("references missing: %#v", body)
				}
			}
			if tc.name == "nine images three audios" && (len(body["reference_images"].([]any)) != 9 || len(body["reference_audio"].([]any)) != 3) {
				t.Fatalf("references missing: %#v", body)
			}
		})
	}
}
