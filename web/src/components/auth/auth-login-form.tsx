import { type FormEvent, useEffect, useId, useState } from "react";
import { App, Button, Checkbox, Divider, Input } from "antd";
import { Info, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { VerificationFields } from "@/components/auth/verification-fields";
import { type AuthView } from "@/lib/auth-entry";
import { getAuthSession, linuxDOLoginURL, login, oidcLoginURL, type AuthSettings } from "@/services/api/auth";
import { ApiError } from "@/services/api/request";
import { emptyVerification, loginVerification, verificationMethods, type VerificationMethod } from "@/services/api/verification";
import { AuthAgreementDialog, AuthNotice, AuthSwitchPrompt, AuthTabs, LinuxDOIcon, authTabId, authTabPanelId, useAuthAgreement } from "./auth-form-parts";

type LoginMethod = "password" | VerificationMethod;

export type AuthFormProps = {
    settings: AuthSettings | null;
    /** 登录成功后的站内地址，第三方登录跳转回站时同样使用。 */
    next: string;
    onAuthenticated: () => void;
    onViewChange: (view: AuthView) => void;
};

/** 密码登录、验证码登录与第三方登录。新账号注册由独立的注册视图处理。 */
export function AuthLoginForm({ settings, settingsFailed, onReloadSettings, next, onAuthenticated, onViewChange }: AuthFormProps & { settingsFailed: boolean; onReloadSettings: () => void }) {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const tabsId = useId();
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [chosenMethod, setChosenMethod] = useState<LoginMethod | null>(null);
    const [verification, setVerification] = useState({ ...emptyVerification });
    const [agreementAccepted, setAgreementAccepted] = useState(false);
    const [agreementOpen, setAgreementOpen] = useState(false);
    const [retryCountdown, setRetryCountdown] = useState(0);
    const agreement = useAuthAgreement(settings);

    // 验证码登录排在密码登录之前；配置读取失败时只保留密码登录。
    const methods: LoginMethod[] = [...(settings ? verificationMethods(settings, "login") : []), "password"];
    const method = chosenMethod && methods.includes(chosenMethod) ? chosenMethod : methods[0];
    const canRegister = Boolean(settings && (settings.firstUser || settings.registrationEnabled));
    const showLinuxDO = Boolean(settings?.linuxdoEnabled && !settings.smsAndEmailRegistration);
    const showOIDC = Boolean(settings?.oidcEnabled);
    // 第三方首次登录可能创建账号，此时才需要在登录页勾选协议。
    const showAgreement = Boolean(settings && canRegister && (showLinuxDO || showOIDC));
    const methodLabel = (value: LoginMethod) => (value === "password" ? t("auth.login.password") : value === "sms" ? t("auth.login.smsTab") : t("auth.login.emailTab"));

    useEffect(() => {
        if (retryCountdown <= 0) return;
        const timer = window.setInterval(() => setRetryCountdown((value) => Math.max(0, value - 1)), 1000);
        return () => window.clearInterval(timer);
    }, [retryCountdown]);

    const finish = async (successText: string) => {
        const { applyUserSession } = await import("@/lib/user-session");
        await applyUserSession(await getAuthSession());
        message.success(successText);
        onAuthenticated();
    };

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (submitting || retryCountdown > 0) return;
        setSubmitting(true);
        try {
            if (method === "password") await login({ username: username.trim(), password });
            else {
                if (!verification.ticket) throw new Error(t("auth.login.needCode"));
                await loginVerification(verification);
            }
            await finish(t("auth.login.success"));
        } catch (error) {
            if (error instanceof ApiError && error.status === 429) setRetryCountdown(Math.max(1, Math.ceil((error.retryAfterMs ?? 60000) / 1000)));
            message.error(error instanceof Error ? error.message : t("auth.login.failed"));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <form onSubmit={submit} className="auth-form">
            {settings?.firstUser ? (
                <AuthNotice icon={<Info className="size-3.5" />} tone="blue">
                    {t("auth.register.firstUser")}
                </AuthNotice>
            ) : null}
            {/* 协议标题只能来自后台配置：读取失败时留下失败态并允许重新读取，不用品牌名顶替。 */}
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
            {methods.length > 1 ? (
                <AuthTabs
                    id={tabsId}
                    label={t("auth.login.method")}
                    items={methods.map((value) => ({ value, label: methodLabel(value) }))}
                    value={method}
                    disabled={submitting}
                    onChange={(value) => {
                        setChosenMethod(value);
                        setVerification({ ...emptyVerification });
                    }}
                />
            ) : null}
            <div {...(methods.length > 1 ? { role: "tabpanel", id: authTabPanelId(tabsId), "aria-labelledby": authTabId(tabsId, method) } : {})} className="auth-form-fields">
                {method === "password" ? (
                    <>
                        <Input size="large" value={username} onChange={(event) => setUsername(event.target.value)} aria-label={t("auth.login.account")} placeholder={t("auth.login.accountPlaceholder")} autoComplete="username" required />
                        <Input.Password
                            size="large"
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            aria-label={t("auth.login.passwordLabel")}
                            placeholder={t("auth.login.passwordPlaceholder")}
                            autoComplete="current-password"
                            required
                        />
                        <div className="auth-form-aside">
                            <button type="button" className="auth-form-link" onClick={() => onViewChange("recovery")}>
                                {t("auth.login.forgot")}
                            </button>
                        </div>
                    </>
                ) : (
                    <VerificationFields key={method} purpose="login" method={method} value={verification} onChange={setVerification} disabled={submitting} />
                )}
            </div>
            {showAgreement ? (
                <div className="auth-agreement-row" data-accepted={agreementAccepted ? "true" : "false"}>
                    <Checkbox checked={agreementAccepted} onChange={(event) => setAgreementAccepted(event.target.checked)}>
                        <span className="auth-agreement-label">{t("auth.register.agree")}</span>
                    </Checkbox>
                    <button type="button" className="auth-agreement-link" onClick={() => setAgreementOpen(true)}>
                        《{agreement.title}》
                    </button>
                </div>
            ) : null}
            <Button type="primary" htmlType="submit" size="large" block loading={submitting} disabled={retryCountdown > 0}>
                {retryCountdown > 0 ? t("auth.register.retryIn", { seconds: retryCountdown }) : t("auth.login.submit")}
            </Button>
            {canRegister ? <AuthSwitchPrompt prompt={t("auth.login.noAccount")} action={t("auth.login.toRegister")} onClick={() => onViewChange("register")} /> : null}
            {showLinuxDO || showOIDC ? (
                <>
                    <Divider plain className="auth-scene-divider auth-form-divider">
                        {t("common.or")}
                    </Divider>
                    {/* 新 Linux.do 账号同样需要同意协议：勾选后才携带同意标志，否则只能登录已绑定账号。 */}
                    {showLinuxDO ? (
                        <Button size="large" block icon={<LinuxDOIcon />} href={linuxDOLoginURL(next, agreementAccepted || undefined)}>
                            {t("auth.login.linuxdo")}
                        </Button>
                    ) : null}
                    {showOIDC ? (
                        <Button size="large" block href={oidcLoginURL(next, agreementAccepted)}>
                            {t("auth.login.oidc")}
                        </Button>
                    ) : null}
                </>
            ) : null}
            {settings && !showAgreement ? (
                <p className="auth-form-legal">
                    {t("auth.login.agreementPrefix")}
                    <button type="button" className="auth-form-link is-strong" onClick={() => setAgreementOpen(true)}>
                        《{agreement.title}》
                    </button>
                </p>
            ) : null}
            <AuthAgreementDialog open={agreementOpen} title={agreement.title} paragraphs={agreement.paragraphs} onClose={() => setAgreementOpen(false)} />
        </form>
    );
}
