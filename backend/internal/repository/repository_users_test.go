package repository

import (
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

// 用户列表搜索覆盖手机号：手机号按 +86 E.164 存储，省略前缀的号码也要命中。
func TestAdminUsersKeywordMatchesPhone(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.AutoMigrate(&model.User{}); err != nil {
		t.Fatal(err)
	}
	for _, user := range []model.User{
		{ID: "hao", Username: "hao", DisplayName: "Hao", Phone: "+8619382120447", Role: model.UserRoleUser, Status: model.UserStatusActive},
		{ID: "writer", Username: "writer", DisplayName: "编剧", Email: "writer@example.com", Role: model.UserRoleUser, Status: model.UserStatusActive},
	} {
		if err := db.Create(&user).Error; err != nil {
			t.Fatal(err)
		}
	}
	repo := New(db)
	for _, tc := range []struct {
		keyword string
		want    string
	}{
		{"19382120447", "hao"},
		{"+8619382120447", "hao"},
		{"writer@example", "writer"},
		{"missing", ""},
	} {
		users, total, err := repo.AdminUsers(tc.keyword, "", "", "", 20, 0)
		if err != nil {
			t.Fatalf("AdminUsers(%q) error = %v", tc.keyword, err)
		}
		if tc.want == "" {
			if total != 0 || len(users) != 0 {
				t.Fatalf("AdminUsers(%q) = %#v/%d, want empty", tc.keyword, users, total)
			}
			continue
		}
		if total != 1 || len(users) != 1 || users[0].ID != tc.want {
			t.Fatalf("AdminUsers(%q) = %#v/%d, want %s", tc.keyword, users, total, tc.want)
		}
	}
}
