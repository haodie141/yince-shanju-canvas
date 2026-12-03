package protocol
import("context";"os";"path/filepath";"testing")
func TestZZDHSeedanceFrameRoles(t *testing.T){
 b,e:=os.ReadFile(filepath.Join("..","..","..","plugin-packages","zzdh-seedance-video","manifest.json"));if e!=nil{t.Fatal(e)};a,e:=LoadInstalledProviders(b,nil);if e!=nil{t.Fatal(e)}
 req:=GenerationRequest{Model:"doubao-seedance-2-0-mini-480p",Prompt:"test",Duration:5,Resolution:"480p",Images:[]MediaReference{{URL:"https://example.com/first.png",Role:"first_frame"},{URL:"https://example.com/last.png",Role:"last_frame"},{URL:"https://example.com/ref.png",Role:"reference_image"}}}
 spec,e:=a[0].BuildCreate(context.Background(),RequestContext{Request:req});if e!=nil{t.Fatal(e)};body:=manifestTestBody(t,spec);images,ok:=body["reference_images"].([]any);if !ok||len(images)!=3{t.Fatalf("images=%v",body["reference_images"])}
 for i,role:=range []string{"first_frame","last_frame","reference_image"}{if images[i].(map[string]any)["role"]!=role{t.Fatalf("role %d=%v",i,images[i])}}
 if _,ok:=body["reference_videos"];ok{t.Fatal("unexpected video")}
}

func TestZZDHSeedanceModesAndReferenceMedia(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "plugin-packages", "zzdh-seedance-video", "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	adapters, err := LoadInstalledProviders(b, nil)
	if err != nil {
		t.Fatal(err)
	}
	adapter := adapters[0]

	for operation, want := range map[string]string{
		"text_to_video":      "t2v",
		"image_to_video":     "fl2v",
		"reference_to_video": "ref2v",
	} {
		request := GenerationRequest{Model: "model", Prompt: "test", Operation: operation}
		spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request})
		if err != nil {
			t.Fatal(err)
		}
		body := manifestTestBody(t, spec)
		if got := body["mode"]; got != want {
			t.Fatalf("operation %s mode = %v, want %s", operation, got, want)
		}
		if _, ok := body["generate_audio"]; ok {
			t.Fatalf("operation %s unexpectedly sends a false generate_audio field", operation)
		}
	}

	request := GenerationRequest{
		Model: "model", Prompt: "test", Operation: "reference_to_video", GenerateAudio: true, Watermark: true,
		Output: OutputOptions{FPS: 24},
		Videos: []MediaReference{{URL: "https://example.com/reference.mp4", Role: "reference_video"}},
		Audios: []MediaReference{{URL: "https://example.com/reference.mp3", Role: "reference_audio"}},
	}
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: request})
	if err != nil {
		t.Fatal(err)
	}
	body := manifestTestBody(t, spec)
	if body["generate_audio"] != true || body["watermark"] != true || body["fps"] != float64(24) {
		t.Fatalf("output options = %#v", body)
	}
	for key, wantRole := range map[string]string{"reference_videos": "reference_video", "reference_audios": "reference_audio"} {
		media, ok := body[key].([]any)
		if !ok || len(media) != 1 {
			t.Fatalf("%s = %v, want one reference", key, body[key])
		}
		if got := media[0].(map[string]any)["role"]; got != wantRole {
			t.Fatalf("%s role = %v, want %s", key, got, wantRole)
		}
	}
}
