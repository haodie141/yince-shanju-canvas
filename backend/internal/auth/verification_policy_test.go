package auth

import (
	"context"
	"errors"
	"strings"
	"testing"

	"yingce/backend/internal/kernel"
	"yingce/backend/internal/model"
)

type stubSMSDelivery struct{ available map[string]bool }

func (s stubSMSDelivery) Available(purpose string) (bool, error) { return s.available[purpose], nil }
func (s stubSMSDelivery) SendCode(context.Context, string, string, string) error {
	return nil
}

type captureSMSDelivery struct {
	available map[string]bool
	code      string
}

func (s *captureSMSDelivery) Available(purpose string) (bool, error) {
	return s.available[purpose], nil
}
func (s *captureSMSDelivery) SendCode(_ context.Context, _ string, _ string, code string) error {
	s.code = code
	return nil
}

// verificationKeyHost 为验证码 HMAC 提供测试密钥。
type verificationKeyHost struct{ Host }

func (verificationKeyHost) SettingsEncryptionKey() ([]byte, error) {
	return []byte("verification-test-key-32-bytes!!!"), nil
}

// 双通道注册页只有一个验证码输入框：短信与邮件必须使用同一个码，
// 否则用户无论填哪一种都会有一路校验失败。
func TestStartVerificationDualChannelSharesCode(t *testing.T) {
	svc, db := newRegistrationTestService(t)
	svc.host = verificationKeyHost{Host: svc.host}
	if err := db.AutoMigrate(&model.AuthVerification{}, &model.NotificationQuota{}); err != nil {
		t.Fatal(err)
	}
	seedRegistrationSetting(t, db, `{"enabled":true}`)
	if err := db.Create(&model.SystemSetting{Key: authPolicyKey, ValueJSON: `{"smsAndEmailRegistration":true}`}).Error; err != nil {
		t.Fatal(err)
	}
	sms := &captureSMSDelivery{available: map[string]bool{"register": true}}
	svc.SetSMSDelivery(sms)
	var emailCode string
	svc.SetMailSender(func(_ EmailSettingValue, _, _ string, body string) error {
		emailCode = codeFromEmailBody(body)
		return nil
	})

	ticket, err := svc.StartVerification(context.Background(), nil, VerificationRequest{Purpose: "register", Method: "sms_email", Email: "member@example.com", Phone: "13900139000", Username: "new-member"})
	if err != nil {
		t.Fatal(err)
	}
	if emailCode == "" || sms.code == "" || emailCode != sms.code {
		t.Fatalf("dual channel codes: email=%q sms=%q, want identical", emailCode, sms.code)
	}
	if _, err := svc.verifyTicket("register", VerificationConfirm{Ticket: ticket.Ticket, EmailCode: emailCode, SMSCode: sms.code}); err != nil {
		t.Fatalf("verifyTicket() error = %v", err)
	}
}

func TestUpdateVerificationPolicyUsesDefaultEmailRegistrationWithoutBlockingSMS(t *testing.T) {
	svc, db := newRegistrationTestService(t)
	if err := db.Where("key = ?", emailSettingKey).Delete(&model.SystemSetting{}).Error; err != nil {
		t.Fatal(err)
	}
	svc.SetSMSDelivery(stubSMSDelivery{available: map[string]bool{"register": true}})
	admin := &model.User{ID: "root", Username: "root", Role: model.UserRoleAdmin, Status: model.UserStatusActive}

	// 默认策略自带邮箱注册；邮件服务未启用时它不会出现在公开设置，也不能阻塞短信注册。
	saved, err := svc.UpdateVerificationPolicy(admin, VerificationPolicy{EmailRegistration: true, SMSRegistration: true})
	if err != nil {
		t.Fatal(err)
	}
	if !saved.SMSRegistration || !saved.EmailRegistration {
		t.Fatalf("saved = %#v", saved)
	}
}

func TestUpdateVerificationPolicyRequiresEmailForNewEmailMethod(t *testing.T) {
	svc, db := newRegistrationTestService(t)
	if err := db.Where("key = ?", emailSettingKey).Delete(&model.SystemSetting{}).Error; err != nil {
		t.Fatal(err)
	}
	admin := &model.User{ID: "root", Username: "root", Role: model.UserRoleAdmin, Status: model.UserStatusActive}

	_, err := svc.UpdateVerificationPolicy(admin, VerificationPolicy{EmailLogin: true})
	var appErr *kernel.AppError
	if !errors.As(err, &appErr) || appErr.Status != 400 || !strings.Contains(appErr.Message, "邮件服务") {
		t.Fatalf("error = %#v", err)
	}
}

func TestUpdateVerificationPolicyRequiresChannelForNewSMSMethod(t *testing.T) {
	svc, _ := newRegistrationTestService(t)
	svc.SetSMSDelivery(stubSMSDelivery{available: map[string]bool{"register": true}})
	admin := &model.User{ID: "root", Username: "root", Role: model.UserRoleAdmin, Status: model.UserStatusActive}

	_, err := svc.UpdateVerificationPolicy(admin, VerificationPolicy{SMSLogin: true})
	var appErr *kernel.AppError
	if !errors.As(err, &appErr) || appErr.Status != 400 || !strings.Contains(appErr.Message, "login") {
		t.Fatalf("error = %#v", err)
	}
}
