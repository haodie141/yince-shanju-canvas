import { type FormEvent, useEffect, useId, useState } from "react";
import { App, Button, Checkbox, Input } from "antd";
import { Info, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { VerificationFields } from "@/components/auth/verification-fields";
import { clearReferralCode, readReferralCode, type AuthView } from "@/lib/auth-entry";
import { getAuthSession, register, type AuthSettings } from "@/services/api/auth";
import { ApiError } from "@/services/api/request";
import { emptyVerification, registrationVerificationRequired, verificationMethods, type VerificationMethod } from "@/services/api/verification";
import { AuthAgreementDialog, AuthNotice, AuthSwitchPrompt, AuthTabs, authTabId, authTabPanelId, useAuthAgreement } from "./auth-form-parts";

/**
 * 独立注册表单：用户名、密码与按后台策略选择的短信/邮箱验证。
 * 登录与注册拆开后，登录页不再用「确认密码后自动创建」的隐式注册流程。
 */
export function AuthRegisterForm({
    settings,
    settingsFailed,
    onReloadSettings,
    onAuthenticated,
    onViewChange,
}: {
    settings: AuthSettings | null;
    settingsFailed: boolean;
    onReloadSettings: () => void;
    onAuthenticated: () => void;
    onViewChange: (view: AuthView) => void;
}) {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const tabsId = useId();
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [email, setEmail] = useState("");
    const [verification, setVerification] = useState({ ...emptyVerification });
    const [chosenMethod, setChosenMethod] = useState<VerificationMethod | null>(null);
    const [agreementAccepted, setAgreementAccepted] = useState(false);
    const [agreementOpen, setAgreementOpen] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [retryCountdown, setRetryCountdown] = useState(0);
    const [referralCode] = useState(readReferralCode);
    const agreement = useAuthAgreement(settings);

    const firstUser = Boolean(settings?.firstUser);
    const canRegister = Boolean(settings && (firstUser || settings.registrationEnabled));
    const verificationRequired = Boolean(settings && registrationVerificationRequired(settings));
    const registerMethods = settings && verificationRequired ? verificationMethods(settings, "register") : [];
    const method = chosenMethod && registerMethods.includes(chosenMethod) ? chosenMethod : registerMethods[0];
    const verificationUnavailable = Boolean(verificationRequired && !method);
    // 验证方式自带邮箱输入时不再重复显示；短信验证时按后台要求补充必填邮箱。
    const showEmailField = Boolean(settings?.emailRequired && method !== "email" && method !== "sms_email");
    const emailRequired = Boolean(settings?.emailRequired);

    useEffect(() => {
        if (retryCountdown <= 0) return;
        const timer = window.setInterval(() => setRetryCountdown((value) => Math.max(0, value - 1)), 1000);
        return () => window.clearInterval(timer);
    }, [retryCountdown]);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (submitting || retryCountdown > 0 || !canRegister) return;
        if (!agreementAccepted) {
            message.warning(t("auth.register.agreeFirst", { title: agreement.title }));
            return;
        }
        if (password !== confirmPassword) {
            message.error(t("auth.register.mismatch"));
            return;
        }
        // 缺少验证码时不再本地拦截：交给服务端先检查用户名。重名用户应看到
        // 「用户名已存在」，而不是被「请先获取本次注册验证码」掩盖真实原因。
        const contactEmail = verification.email || email.trim();
        if (emailRequired && !contactEmail) {
            message.error(t("auth.login.emailRequired"));
            return;
        }
        setSubmitting(true);
        try {
            await register({
                username: username.trim(),
                password,
                acceptedTerms: true,
                ...(contactEmail ? { email: contactEmail } : {}),
                ...(verificationRequired ? { ticket: verification.ticket, phone: verification.phone || undefined, smsCode: verification.smsCode || undefined, emailCode: verification.emailCode || undefined } : {}),
                ...(referralCode ? { referralCode } : {}),
            });
            clearReferralCode();
            if (!firstUser) window.sessionStorage.setItem("yingce:model-setup-guide", "1");
            const { applyUserSession } = await import("@/lib/user-session");
            await applyUserSession(await getAuthSession());
            message.success(firstUser ? t("auth.register.adminCreated") : t("auth.register.success"));
            onAuthenticated();
        } catch (error) {
            if (error instanceof ApiError && error.status === 429) setRetryCountdown(Math.max(1, Math.ceil((error.retryAfterMs ?? 60000) / 1000)));
            message.error(error instanceof Error ? error.message : t("auth.register.failed"));
        } finally {
            setSubmitting(false);
        }
    };

    if (settings && !canRegister) {
        return (
            <div className="auth-form">
                <AuthNotice icon={<Info className="size-3.5" />} tone="amber">
                    {t("auth.register.closed")}
                </AuthNotice>
                <AuthSwitchPrompt prompt={t("auth.register.hasAccount")} action={t("auth.register.toLogin")} onClick={() => onViewChange("login")} />
            </div>
        );
    }

    return (
        <form onSubmit={submit} className="auth-form">
            {firstUser ? (
                <AuthNotice icon={<Info className="size-3.5" />} tone="blue">
                    {t("auth.register.firstUser")}
                </AuthNotice>
            ) : null}
            {settingsFailed ? (
                <AuthNotice icon={<TriangleAlert className="size-3.5" />}>
                    <span>
                        {t("auth.register.settingsFailed")}{" "}
                        <button type="button" className="auth-form-link is-strong" onClick={onReloadSettings}>
                            {t("auth.register.reload")}
                        </button>
                    </span>
                </AuthNotice>
            ) : null}
            {verificationUnavailable ? <AuthNotice icon={<TriangleAlert className="size-3.5" />}>{t("auth.register.noMethod")}</AuthNotice> : null}
            <div className="auth-form-fields">
                <Input
                    size="large"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    aria-label={t("auth.register.username")}
                    placeholder={t("auth.register.usernamePlaceholder")}
                    autoComplete="username"
                    required
                    disabled={!canRegister || submitting}
                />
                <Input.Password
                    size="large"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    aria-label={t("auth.register.password")}
                    placeholder={t("auth.register.passwordPlaceholder")}
                    autoComplete="new-password"
                    required
                    disabled={!canRegister || submitting}
                />
                <Input.Password
                    size="large"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    aria-label={t("auth.register.confirmPassword")}
                    placeholder={t("auth.register.confirmPlaceholder")}
                    autoComplete="new-password"
                    required
                    disabled={!canRegister || submitting}
                />
                {showEmailField ? (
                    <Input
                        size="large"
                        type="email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        aria-label={emailRequired ? t("auth.verification.email") : t("auth.register.emailOptional")}
                        placeholder={emailRequired ? t("auth.login.emailRequiredPlaceholder") : t("auth.register.emailPlaceholder")}
                        autoComplete="email"
                        required={emailRequired}
                        disabled={!canRegister || submitting}
                    />
                ) : null}
                {registerMethods.length > 1 ? (
                    <AuthTabs
                        id={`${tabsId}-register`}
                        label={t("auth.register.method")}
                        items={registerMethods.map((value) => ({ value, label: value === "sms" ? t("auth.register.smsTab") : t("auth.register.emailTab") }))}
                        value={method}
                        disabled={submitting}
                        onChange={(value) => {
                            setChosenMethod(value);
                            setVerification({ ...emptyVerification });
                        }}
                    />
                ) : null}
                {method ? (
                    <VerificationFields
                        key={method}
                        purpose="register"
                        method={method}
                        username={username}
                        sendBlockedReason={agreementAccepted ? undefined : t("auth.register.agreeFirst", { title: agreement.title })}
                        value={verification}
                        onChange={setVerification}
                        disabled={submitting}
                    />
                ) : null}
            </div>
            {canRegister ? (
                <div className="auth-agreement-row" data-accepted={agreementAccepted ? "true" : "false"}>
                    <Checkbox checked={agreementAccepted} onChange={(event) => setAgreementAccepted(event.target.checked)} disabled={submitting}>
                        <span className="auth-agreement-label">{t("auth.register.agree")}</span>
                    </Checkbox>
                    <button type="button" className="auth-agreement-link" onClick={() => setAgreementOpen(true)}>
                        《{agreement.title}》
                    </button>
                </div>
            ) : null}
            <Button type="primary" htmlType="submit" size="large" block loading={submitting} disabled={!canRegister || verificationUnavailable || !agreementAccepted || retryCountdown > 0}>
                {retryCountdown > 0 ? t("auth.register.retryIn", { seconds: retryCountdown }) : t("auth.register.submit")}
            </Button>
            <AuthSwitchPrompt prompt={t("auth.register.hasAccount")} action={t("auth.register.toLogin")} onClick={() => onViewChange("login")} />
            <AuthAgreementDialog open={agreementOpen} title={agreement.title} paragraphs={agreement.paragraphs} onClose={() => setAgreementOpen(false)} />
        </form>
    );
}
