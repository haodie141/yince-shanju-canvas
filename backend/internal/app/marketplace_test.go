package app

import (
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func newMarketAppTestService(t *testing.T) *Service {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.SystemSetting{}, &model.AdminAuditEvent{}); err != nil {
		t.Fatal(err)
	}
	return New(repository.New(db), t.TempDir())
}

func TestMarketPolicyDefaultsOpenWithoutSetting(t *testing.T) {
	svc := newMarketAppTestService(t)
	policy, err := svc.MarketPolicy()
	if err != nil {
		t.Fatalf("MarketPolicy() error = %v", err)
	}
	if policy.Paused {
		t.Fatalf("market should default to open, got %+v", policy)
	}
}

func TestMarketPolicyPersistsPausedSwitch(t *testing.T) {
	svc := newMarketAppTestService(t)
	admin := &model.User{ID: "admin-1", Role: model.UserRoleAdmin}
	saved, err := svc.AdminUpdateMarketPolicy(admin, true)
	if err != nil {
		t.Fatalf("pause market: %v", err)
	}
	if !saved.Paused {
		t.Fatalf("saved policy = %+v", saved)
	}
	policy, err := svc.MarketPolicy()
	if err != nil || !policy.Paused {
		t.Fatalf("MarketPolicy() = %+v %v", policy, err)
	}
	if _, err := svc.AdminUpdateMarketPolicy(admin, false); err != nil {
		t.Fatalf("resume market: %v", err)
	}
	policy, err = svc.MarketPolicy()
	if err != nil || policy.Paused {
		t.Fatalf("resumed policy = %+v %v", policy, err)
	}
}

func TestSplitMarketScriptChapters(t *testing.T) {
	chapters := splitMarketScriptChapters("第一章 开端\n雨夜。\r\n第二章 反转\n录音带。")
	if len(chapters) != 2 {
		t.Fatalf("chapters = %#v", chapters)
	}
	if chapters[0].Title != "第一章" || chapters[1].Title != "第二章" {
		t.Fatalf("chapter titles = %#v", chapters)
	}
	if chapters[1].Text != "第二章 反转\n录音带。" {
		t.Fatalf("chapter text = %q", chapters[1].Text)
	}

	single := splitMarketScriptChapters("没有任何章节标题的完整正文")
	if len(single) != 1 || single[0].Title != "完整剧本" {
		t.Fatalf("single chapter = %#v", single)
	}
	if splitMarketScriptChapters("   ") != nil {
		t.Fatal("blank script should not create chapters")
	}
}
