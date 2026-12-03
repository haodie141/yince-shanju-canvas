import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (path: string) => readFileSync(resolve(import.meta.dir, "../src", path), "utf8");

describe("注册服务协议与登录注册拆分", () => {
    test("注册表单先填写账号密码与验证方式，再展示协议入口并保留注册限流", () => {
        const source = read("components/auth/auth-register-form.tsx");
        const passwordIndex = source.indexOf('aria-label={t("auth.register.confirmPassword")}');
        const agreementIndex = source.indexOf("Checkbox checked={agreementAccepted}");
        const submitIndex = source.indexOf('htmlType="submit"');

        expect(passwordIndex).toBeGreaterThanOrEqual(0);
        expect(agreementIndex).toBeGreaterThan(passwordIndex);
        expect(submitIndex).toBeGreaterThan(agreementIndex);
        expect(source).toContain("[agreementAccepted, setAgreementAccepted] = useState(false)");
        expect(source).toContain("!agreementAccepted");
        expect(source).toContain("if (submitting || retryCountdown > 0 || !canRegister) return;");
    });

    test("登录页不再自动注册，注册表单单独提交同意状态", () => {
        const login = read("components/auth/auth-login-form.tsx");
        const register = read("components/auth/auth-register-form.tsx");
        const api = read("services/api/auth.ts");

        expect(register).toContain("acceptedTerms: true");
        expect(register).toContain("await register({");
        expect(register).toContain('message.warning(t("auth.register.agreeFirst", { title: agreement.title }))');
        expect(login).not.toContain("autoRegister");
        expect(login).not.toContain('reason === "account_not_registered"');
        expect(login).toContain('onViewChange("register")');
        // 未勾选协议时不携带同意标志，Linux.do 只能登录已绑定账号。
        expect(login).toContain("linuxDOLoginURL(next, agreementAccepted || undefined)");
        expect(api).toContain("acceptedTerms: boolean");
        expect(api).toContain("acceptedTerms?: boolean");
    });

    test("协议标题与条款来自后台配置而不是硬编码常量", () => {
        const parts = read("components/auth/auth-form-parts.tsx");
        const register = read("components/auth/auth-register-form.tsx");

        expect(register).not.toContain("SERVICE_AGREEMENT");
        expect(parts).toContain("settings?.agreementTitle");
        expect(parts).toContain("settings?.agreementContent");
        expect(parts).toContain("title={title}");
        expect(parts).toContain("paragraphs.map");
        expect(register).toContain("<AuthAgreementDialog open={agreementOpen} title={agreement.title}");
        // 条款留空时的占位提示；断言关键词而非整句，允许后续补充指引文案。中文源文案在 zh-CN 目录。
        const zhCatalog = read("i18n/messages/zh-CN.ts");
        expect(parts).toContain('t("auth.register.agreementEmpty")');
        expect(zhCatalog).toContain("服务协议内容待补充");
    });

    test("读取设置失败时不猜协议标题，改为提示并允许重新读取", () => {
        const register = read("components/auth/auth-register-form.tsx");
        const panel = read("components/auth/auth-panel.tsx");
        const store = read("stores/use-auth-settings-store.ts");

        // 失败必须留下状态位，不能静默降级成品牌名拼接的协议名。
        expect(store).toContain('set({ status: "error" })');
        expect(panel).toContain("settingsFailed={failed}");
        const zhCatalog = read("i18n/messages/zh-CN.ts");
        expect(register).toContain('t("auth.register.settingsFailed")');
        expect(zhCatalog).toContain("读取注册设置失败，暂时无法确认服务协议名称与条款。");
        expect(register).toContain("onClick={onReloadSettings}");
        expect(register).toContain("{settingsFailed ? (");
        expect(register).toContain("<AuthAgreementDialog");
    });

    test("登录和注册使用独立视图，注册页标题不再复用登录页主题标题", () => {
        const panel = read("components/auth/auth-panel.tsx");

        expect(panel).toContain("AuthRegisterForm");
        expect(panel).toContain('view === "register"');
        expect(panel).toContain('t("auth.panel.registerTitle", { brand })');
        expect(panel).toContain('themeLoginTitle || t("auth.panel.loginTitle", { brand })');
    });

    test("注册缺少验证码时不本地拦截，发码请求携带用户名供后端先判重名", () => {
        const register = read("components/auth/auth-register-form.tsx");
        const fields = read("components/auth/verification-fields.tsx");

        // 本地拦截会让重名用户只看到「请先获取本次注册验证码」，真实原因被掩盖。
        expect(register).not.toContain("verificationRequired && !verification.ticket");
        expect(register).toContain('purpose="register"');
        expect(register).toContain("username={username}");
        expect(fields).toContain('purpose === "register" ? username?.trim()');
    });

    test("注册页必须先勾选服务协议才能发送验证码", () => {
        const register = read("components/auth/auth-register-form.tsx");
        const fields = read("components/auth/verification-fields.tsx");

        // 发送按钮在未同意协议时保持可点，点击后提示先勾选，而不是静默禁用。
        expect(register).toContain('sendBlockedReason={agreementAccepted ? undefined : t("auth.register.agreeFirst"');
        expect(fields).toContain("if (sendBlockedReason)");
        expect(fields).toContain("message.warning(sendBlockedReason)");
    });

    test("公开认证设置暴露协议字段，管理接口可回传协议正文", () => {
        const auth = read("services/api/auth.ts");
        const wallet = read("services/api/wallet.ts");
        const panel = read("pages/admin/components/access-settings-panel.tsx");

        expect(auth).toContain("agreementTitle?: string;");
        expect(auth).toContain("agreementContent?: string;");
        expect(wallet).toContain("agreementTitle?: string");
        expect(wallet).toContain("agreementContent?: string");
        expect(panel).toContain("服务协议名称与条款");
        expect(panel).toContain("saveAgreement");
    });
});
