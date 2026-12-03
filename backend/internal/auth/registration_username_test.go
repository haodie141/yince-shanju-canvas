package auth

import (
	"context"
	"errors"
	"testing"

	"yingce/backend/internal/kernel"
	"yingce/backend/internal/model"
)

// TestRegisterDuplicateUsernameReportsUsernameConflict 覆盖「重名 + 新手机号」：
// 用户名冲突必须先于「请先获取本次注册验证码」和联系方式占用提示返回。
func TestRegisterDuplicateUsernameReportsUsernameConflict(t *testing.T) {
	svc, db := newRegistrationTestService(t)
	seedRegistrationSetting(t, db, `{"enabled":true}`)

	_, err := svc.Register(RegisterRequest{Username: "admin", Phone: "13900139000", Password: "test-password", AcceptedTerms: true})
	var appErr *kernel.AppError
	if !errors.As(err, &appErr) || appErr.Status != 400 || appErr.Message != "用户名已存在" {
		t.Fatalf("Register() error = %v", err)
	}
}

// TestStartVerificationReportsDuplicateUsername 保证用户在「获取验证码」阶段
// 就能看到重名原因，而不是先收到「该邮箱或手机号已被使用」。
func TestStartVerificationReportsDuplicateUsername(t *testing.T) {
	svc, db := newRegistrationTestService(t)
	seedRegistrationSetting(t, db, `{"enabled":true}`)
	if err := db.Create(&model.SystemSetting{Key: authPolicyKey, ValueJSON: `{"smsRegistration":true}`}).Error; err != nil {
		t.Fatal(err)
	}
	svc.SetSMSDelivery(stubSMSDelivery{available: map[string]bool{"register": true}})

	_, err := svc.StartVerification(context.Background(), nil, VerificationRequest{Purpose: "register", Method: "sms", Phone: "13900139000", Username: "admin"})
	var appErr *kernel.AppError
	if !errors.As(err, &appErr) || appErr.Status != 400 || appErr.Message != "用户名已存在" {
		t.Fatalf("StartVerification() error = %v", err)
	}
}
