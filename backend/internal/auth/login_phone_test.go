package auth

import (
	"errors"
	"testing"
	"time"

	"gorm.io/gorm"
	"yingce/backend/internal/kernel"
	"yingce/backend/internal/model"
)

func seedPhoneUser(t *testing.T, db *gorm.DB, phone string) *model.User {
	t.Helper()
	hash, err := HashPassword("test-password")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	user := &model.User{ID: "phone-member", Username: "phone-member", Phone: kernel.MainlandPhoneE164(phone), PhoneVerifiedAt: &now, Status: model.UserStatusActive, PasswordHash: hash, CreatedAt: now, UpdatedAt: now}
	if err := db.Create(user).Error; err != nil {
		t.Fatal(err)
	}
	return user
}

func TestLoginByPhoneAfterRegistration(t *testing.T) {
	svc, db := newRegistrationTestService(t)
	seedPhoneUser(t, db, "13800138000")

	for _, account := range []string{"13800138000", "+8613800138000", "phone-member"} {
		result, err := svc.Login(LoginRequest{Username: account, Password: "test-password"})
		if err != nil {
			t.Fatalf("Login(%q) error = %v", account, err)
		}
		if result.User.ID != "phone-member" {
			t.Fatalf("Login(%q) user = %#v", account, result.User)
		}
	}
}

func TestLoginUnknownPhoneKeepsGenericFailure(t *testing.T) {
	svc, db := newRegistrationTestService(t)
	seedPhoneUser(t, db, "13800138000")
	seedRegistrationSetting(t, db, `{"enabled":true}`)

	_, err := svc.Login(LoginRequest{Username: "13900139000", Password: "test-password", AutoRegister: true})
	var appErr *kernel.AppError
	if !errors.As(err, &appErr) || appErr.Status != 401 || appErr.Reason == kernel.ReasonAccountNotRegistered {
		t.Fatalf("Login() error = %#v", err)
	}
}

// 手机号登录日志按 11 位号码脱敏，不保留 +86 国家码。
func TestMaskLoginAccountForMainlandPhone(t *testing.T) {
	for _, account := range []string{"13800138000", "+8613800138000"} {
		if masked := MaskLoginAccount(account); masked != "138****8000" {
			t.Fatalf("MaskLoginAccount(%q) = %q, want 138****8000", account, masked)
		}
	}
}

// 未注册手机号的两种写法共用同一个限流桶，避免换写法绕过账号级限流。
func TestLoginRateLimitSubjectMergesPhoneFormats(t *testing.T) {
	svc, _ := newRegistrationTestService(t)
	for _, account := range []string{"13900139000", "+8613900139000"} {
		subject, err := svc.LoginRateLimitSubject(account)
		if err != nil {
			t.Fatal(err)
		}
		if subject != "input:+8613900139000" {
			t.Fatalf("LoginRateLimitSubject(%q) = %q", account, subject)
		}
	}
}
