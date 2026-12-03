import { App, Button, Input, InputNumber, Skeleton } from "antd";
import type { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import { MessageSquareText, Pencil, Plus, RefreshCw, Send, ServerCog, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { fetchAdminPlugins } from "@/services/api/plugins";
import {
    deleteSMSChannel,
    listSMSChannels,
    listSMSRecords,
    saveSMSChannel,
    smsPurposeLabels,
    testSMSChannel,
    type SMSChannel,
    type SMSChannelInput,
    type SMSProvider,
    type SMSRecord,
    type SMSRecordPage,
    type SMSTemplate,
    type SMSTemplatePurpose,
} from "@/services/api/sms";
import { AdminDataTable, AdminEmpty, AdminRowActions, AdminStatusBadge, PaginationBar, SettingsSectionCard } from "./admin-ui";
import { AdminDrawer, AdminModal } from "../ui/overlays";
import { AdminCallout, Select, Switch } from "../ui/controls";

const providerLabels: Record<SMSProvider, string> = { tencent: "腾讯云", aliyun: "阿里云" };
const purposes: SMSTemplatePurpose[] = ["register", "login", "bind"];
const recordStateMeta: Record<string, { label: string; tone: "success" | "warning" | "error" | "neutral" }> = {
    accepted: { label: "已受理", tone: "success" },
    rejected: { label: "明确失败", tone: "error" },
    unknown: { label: "结果未知", tone: "warning" },
};

type TemplateDraft = {
    purpose: SMSTemplatePurpose;
    templateId: string;
    includeMinutes: boolean;
    /** 阿里云模板变量名；腾讯云固定为 0/1，不使用这两个字段。 */
    codeParamName: string;
    minutesParamName: string;
};

type ChannelDraft = {
    name: string;
    provider: SMSProvider;
    enabled: boolean;
    priority: number;
    dailyLimit: number;
    signName: string;
    appId: string;
    accessId: string;
    accessKey: string;
    templates: TemplateDraft[];
};

function templateDraft(value?: SMSTemplate): TemplateDraft {
    return {
        purpose: value?.purpose || "register",
        templateId: value?.templateId || "",
        includeMinutes: Boolean(value?.parameters.some((parameter) => parameter.value === "minutes")),
        codeParamName: value?.parameters.find((parameter) => parameter.value === "code")?.name || "code",
        minutesParamName: value?.parameters.find((parameter) => parameter.value === "minutes")?.name || "minutes",
    };
}

function channelDraft(channel: SMSChannel | null): ChannelDraft {
    if (!channel) {
        return { name: "", provider: "tencent", enabled: true, priority: 100, dailyLimit: 200, signName: "", appId: "", accessId: "", accessKey: "", templates: [templateDraft()] };
    }
    return {
        name: channel.name,
        provider: channel.provider,
        enabled: channel.enabled,
        priority: channel.priority,
        dailyLimit: channel.dailyLimit,
        signName: channel.signName,
        appId: channel.appId,
        accessId: "",
        accessKey: "",
        templates: channel.templates.length ? channel.templates.map(templateDraft) : [templateDraft()],
    };
}

function buildTemplates(draft: ChannelDraft): SMSTemplate[] {
    return draft.templates.map((template) => {
        const parameters =
            draft.provider === "tencent"
                ? [{ name: "0", value: "code" as const }, ...(template.includeMinutes ? [{ name: "1", value: "minutes" as const }] : [])]
                : [{ name: template.codeParamName.trim(), value: "code" as const }, ...(template.includeMinutes ? [{ name: template.minutesParamName.trim(), value: "minutes" as const }] : [])];
        return { purpose: template.purpose, templateId: template.templateId.trim(), parameters };
    });
}

function validateDraft(draft: ChannelDraft, editing: boolean, hasCredentials: boolean): string {
    if (!draft.name.trim()) return "请填写渠道名称";
    if (!draft.signName.trim()) return "请填写短信签名";
    if (draft.provider === "tencent" && !draft.appId.trim()) return "腾讯云必须填写短信 SDK AppID";
    if (draft.priority < 0 || draft.priority > 1000) return "优先级必须在 0–1000";
    if (draft.dailyLimit < 1 || draft.dailyLimit > 100000) return "日限额必须在 1–100000";
    if (draft.templates.length < 1 || draft.templates.length > 3) return "请配置 1–3 个场景模板";
    const seen = new Set<string>();
    for (const template of draft.templates) {
        if (seen.has(template.purpose)) return "场景模板不能重复";
        seen.add(template.purpose);
        if (!template.templateId.trim()) return "请填写模板 ID";
        if (draft.provider === "aliyun") {
            const names = [template.codeParamName.trim(), ...(template.includeMinutes ? [template.minutesParamName.trim()] : [])];
            if (names.some((name) => !/^[a-zA-Z0-9_]{1,40}$/.test(name))) return "阿里云模板参数名仅支持字母、数字和下划线";
            if (new Set(names).size !== names.length) return "模板参数名不能重复";
        }
    }
    if (!editing || !hasCredentials) {
        if (!draft.accessId.trim() || !draft.accessKey.trim()) return "请填写短信凭据（SecretId / SecretKey）";
    } else if (Boolean(draft.accessId.trim()) !== Boolean(draft.accessKey.trim())) {
        return "更换凭据时需同时填写 SecretId 和 SecretKey";
    }
    return "";
}

function SMSChannelEditor({ channel, onClose, onSaved }: { channel: SMSChannel | null; onClose: () => void; onSaved: () => void }) {
    const { message } = App.useApp();
    const [draft, setDraft] = useState(() => channelDraft(channel));
    const [saving, setSaving] = useState(false);
    const editing = Boolean(channel);
    const update = (patch: Partial<ChannelDraft>) => setDraft((current) => ({ ...current, ...patch }));
    const updateTemplate = (index: number, patch: Partial<TemplateDraft>) => setDraft((current) => ({ ...current, templates: current.templates.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)) }));

    const submit = async () => {
        const error = validateDraft(draft, editing, Boolean(channel?.hasCredentials));
        if (error) {
            message.warning(error);
            return;
        }
        setSaving(true);
        try {
            const input: SMSChannelInput = {
                name: draft.name.trim(),
                provider: draft.provider,
                enabled: draft.enabled,
                priority: draft.priority,
                dailyLimit: draft.dailyLimit,
                signName: draft.signName.trim(),
                appId: draft.appId.trim(),
                templates: buildTemplates(draft),
                version: channel?.version || 1,
                ...(draft.accessId.trim() ? { accessId: draft.accessId.trim(), accessKey: draft.accessKey.trim() } : {}),
            };
            await saveSMSChannel(channel?.id ?? null, input);
            message.success(editing ? "短信渠道已保存" : "短信渠道已创建");
            onSaved();
            onClose();
        } catch (cause) {
            message.error(cause instanceof Error ? cause.message : "保存短信渠道失败");
        } finally {
            setSaving(false);
        }
    };

    return (
        <AdminDrawer
            open
            width={640}
            title={editing ? "编辑短信渠道" : "新增短信渠道"}
            onClose={onClose}
            extra={
                <Button type="primary" loading={saving} onClick={() => void submit()}>
                    保存渠道
                </Button>
            }
        >
            <div className="admin-settings-stack">
                {channel && !channel.pluginEnabled ? (
                    <AdminCallout tone="warning" title="短信插件未启用">
                        请先在插件管理启用「腾讯云短信」或「阿里云短信」，否则该渠道不能启用。
                    </AdminCallout>
                ) : null}
                <div className="grid gap-3">
                    <label className="grid gap-1 text-xs">
                        <span className="text-foreground/60">渠道名称</span>
                        <Input value={draft.name} maxLength={240} placeholder="例如：腾讯云主渠道" onChange={(event) => update({ name: event.target.value })} />
                    </label>
                    <label className="grid gap-1 text-xs">
                        <span className="text-foreground/60">供应商（创建后不可修改）</span>
                        <Select<SMSProvider>
                            value={draft.provider}
                            disabled={editing}
                            options={[
                                { value: "tencent", label: "腾讯云" },
                                { value: "aliyun", label: "阿里云" },
                            ]}
                            onChange={(value) => update({ provider: value })}
                            ariaLabel="短信供应商"
                        />
                    </label>
                    <label className="grid gap-1 text-xs">
                        <span className="text-foreground/60">短信签名（填写控制台里的签名内容，不是签名 ID）</span>
                        <Input value={draft.signName} maxLength={240} placeholder="例如：北京时光跳跃" onChange={(event) => update({ signName: event.target.value })} />
                    </label>
                    <label className="grid gap-1 text-xs">
                        <span className="text-foreground/60">短信 SDK AppID{draft.provider === "tencent" ? "（腾讯云必填）" : "（阿里云可留空）"}</span>
                        <Input value={draft.appId} maxLength={80} placeholder="腾讯云应用管理里的 SmsSdkAppId" onChange={(event) => update({ appId: event.target.value })} />
                    </label>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <label className="grid gap-1 text-xs">
                            <span className="text-foreground/60">AccessID / SecretId</span>
                            <Input value={draft.accessId} autoComplete="off" placeholder={channel?.hasCredentials ? "已配置，留空不改" : "SecretId"} onChange={(event) => update({ accessId: event.target.value })} />
                        </label>
                        <label className="grid gap-1 text-xs">
                            <span className="text-foreground/60">AccessKey / SecretKey</span>
                            <Input.Password value={draft.accessKey} autoComplete="off" placeholder={channel?.hasCredentials ? "已配置，留空不改" : "SecretKey"} onChange={(event) => update({ accessKey: event.target.value })} />
                        </label>
                    </div>
                    <div className="grid items-end gap-3 sm:grid-cols-3">
                        <label className="grid gap-1 text-xs">
                            <span className="text-foreground/60">优先级（0–1000，越小越优先）</span>
                            <InputNumber className="w-full" min={0} max={1000} value={draft.priority} onChange={(value) => update({ priority: Number(value ?? 0) })} />
                        </label>
                        <label className="grid gap-1 text-xs">
                            <span className="text-foreground/60">日限额（1–100000）</span>
                            <InputNumber className="w-full" min={1} max={100000} value={draft.dailyLimit} onChange={(value) => update({ dailyLimit: Number(value ?? 1) })} />
                        </label>
                        <label className="flex items-center justify-between gap-3 rounded border px-3 py-2 text-xs" style={{ borderColor: "var(--admin-border)" }}>
                            <span>
                                <span className="block font-medium">启用渠道</span>
                                <span className="text-foreground/50">关闭后不参与验证码发送</span>
                            </span>
                            <Switch checked={draft.enabled} aria-label="启用短信渠道" onChange={(checked) => update({ enabled: checked })} />
                        </label>
                    </div>
                </div>

                <div className="grid gap-2">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <h3 className="m-0 text-sm font-medium">场景模板</h3>
                            <p className="m-0 text-xs text-foreground/50">每个场景绑定一个云端正文模板；注册只需要注册模板。</p>
                        </div>
                        <Button
                            size="small"
                            icon={<Plus className="size-3.5" />}
                            disabled={draft.templates.length >= 3}
                            onClick={() => {
                                const unused = purposes.find((purpose) => !draft.templates.some((template) => template.purpose === purpose));
                                update({ templates: [...draft.templates, templateDraft({ purpose: unused || "register", templateId: "", parameters: [] })] });
                            }}
                        >
                            添加场景
                        </Button>
                    </div>
                    {draft.templates.map((template, index) => (
                        <div key={index} className="grid gap-3 rounded border p-3" style={{ borderColor: "var(--admin-border)" }}>
                            <div className="grid items-end gap-3 sm:grid-cols-2">
                                <label className="grid gap-1 text-xs">
                                    <span className="text-foreground/60">使用场景</span>
                                    <Select<SMSTemplatePurpose>
                                        value={template.purpose}
                                        options={purposes.map((purpose) => ({ value: purpose, label: smsPurposeLabels[purpose], disabled: draft.templates.some((item, itemIndex) => itemIndex !== index && item.purpose === purpose) }))}
                                        onChange={(value) => updateTemplate(index, { purpose: value })}
                                        ariaLabel="短信模板场景"
                                    />
                                </label>
                                <label className="grid gap-1 text-xs">
                                    <span className="text-foreground/60">云端模板 ID</span>
                                    <Input value={template.templateId} maxLength={100} placeholder="正文模板管理里的模板 ID" onChange={(event) => updateTemplate(index, { templateId: event.target.value })} />
                                </label>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <label className="grid gap-1 text-xs">
                                    <span className="text-foreground/60">验证码参数名</span>
                                    <Input value={draft.provider === "tencent" ? "0" : template.codeParamName} disabled={draft.provider === "tencent"} maxLength={40} onChange={(event) => updateTemplate(index, { codeParamName: event.target.value })} />
                                </label>
                                <label className="flex items-center gap-2 text-xs">
                                    <Switch checked={template.includeMinutes} aria-label="模板包含有效期" onChange={(checked) => updateTemplate(index, { includeMinutes: checked })} />
                                    <span>模板含「{draft.provider === "tencent" ? "2" : template.minutesParamName}」分钟有效期参数（固定 10 分钟）</span>
                                </label>
                            </div>
                            {draft.provider === "aliyun" && template.includeMinutes ? (
                                <label className="grid gap-1 text-xs">
                                    <span className="text-foreground/60">有效期参数名</span>
                                    <Input value={template.minutesParamName} maxLength={40} onChange={(event) => updateTemplate(index, { minutesParamName: event.target.value })} />
                                </label>
                            ) : null}
                            {draft.templates.length > 1 ? (
                                <div className="flex justify-end">
                                    <Button type="text" size="small" danger onClick={() => update({ templates: draft.templates.filter((_, itemIndex) => itemIndex !== index) })}>
                                        移除场景
                                    </Button>
                                </div>
                            ) : null}
                        </div>
                    ))}
                    <p className="m-0 text-xs text-foreground/50">
                        腾讯云参数按 {"{1}"}、{"{2}"} 顺序映射：参数 0 是验证码，参数 1 是分钟数；验证码只放内存，不落库。
                    </p>
                </div>
            </div>
        </AdminDrawer>
    );
}

function SMSTestModal({ channel, onClose }: { channel: SMSChannel; onClose: () => void }) {
    const { message } = App.useApp();
    const [phone, setPhone] = useState("");
    const [purpose, setPurpose] = useState<SMSTemplatePurpose>(channel.templates[0]?.purpose || "register");
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState<SMSRecord | null>(null);
    const send = async () => {
        if (!phone.trim()) {
            message.warning("请填写接收手机号");
            return;
        }
        setSending(true);
        try {
            const record = await testSMSChannel(channel.id, { phone: phone.trim(), purpose });
            setResult(record);
            if (record.state === "accepted") message.success("短信已受理；受理不等于送达，请以实际收到为准");
            else if (record.state === "unknown") message.warning("短信受理结果未知，请勿立即重复发送");
            else message.error("短信服务商拒绝了本次发送，请检查模板与签名配置");
        } catch (cause) {
            message.error(cause instanceof Error ? cause.message : "试发短信失败");
        } finally {
            setSending(false);
        }
    };
    return (
        <AdminModal open title="试发短信" okText="确认发送" confirmLoading={sending} onOk={() => void send()} onCancel={onClose}>
            <div className="grid gap-3">
                <AdminCallout tone="warning" title="试发会产生真实短信费用">
                    只会发往一个号码，并写入发送记录；不会创建可用于登录的验证码。
                </AdminCallout>
                <label className="grid gap-1 text-xs">
                    <span className="text-foreground/60">接收手机号</span>
                    <Input value={phone} inputMode="tel" placeholder="中国大陆手机号，可省略 +86" onChange={(event) => setPhone(event.target.value)} />
                </label>
                <label className="grid gap-1 text-xs">
                    <span className="text-foreground/60">使用场景</span>
                    <Select<SMSTemplatePurpose> value={purpose} options={channel.templates.map((template) => ({ value: template.purpose, label: smsPurposeLabels[template.purpose] }))} onChange={setPurpose} ariaLabel="试发短信场景" />
                </label>
                {result ? (
                    <AdminCallout tone={result.state === "accepted" ? "info" : result.state === "unknown" ? "warning" : "error"} title={recordStateMeta[result.state]?.label || result.state}>
                        {result.requestId ? `请求 ID：${result.requestId}` : result.errorCode ? `错误：${result.errorCode}` : "未返回供应商流水号"}
                    </AdminCallout>
                ) : null}
            </div>
        </AdminModal>
    );
}

function recordPurposeLabel(purpose: string) {
    if (purpose.startsWith("test:")) {
        const scene = purpose.slice(5);
        return `试发 · ${smsPurposeLabels[scene as SMSTemplatePurpose] || scene}`;
    }
    return smsPurposeLabels[purpose as SMSTemplatePurpose] || purpose;
}

export default function SMSSettingsPanel() {
    const { message, modal } = App.useApp();
    const [channels, setChannels] = useState<SMSChannel[]>([]);
    const [smsPluginReady, setSMSPluginReady] = useState<boolean | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState("");
    const [reloadKey, setReloadKey] = useState(0);
    const [editor, setEditor] = useState<{ open: boolean; channel: SMSChannel | null }>({ open: false, channel: null });
    const [testChannel, setTestChannel] = useState<SMSChannel | null>(null);
    const [records, setRecords] = useState<SMSRecordPage | null>(null);
    const [recordsLoading, setRecordsLoading] = useState(true);
    const [recordsError, setRecordsError] = useState("");
    const [recordChannel, setRecordChannel] = useState("");
    const [recordState, setRecordState] = useState("");
    const [recordPage, setRecordPage] = useState(1);
    const [recordSize, setRecordSize] = useState(20);
    const [recordReloadKey, setRecordReloadKey] = useState(0);

    const reload = useCallback(() => setReloadKey((value) => value + 1), []);

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setLoadError("");
        void Promise.all([listSMSChannels(controller.signal), fetchAdminPlugins()])
            .then(([result, pluginData]) => {
                if (controller.signal.aborted) return;
                setChannels(result);
                setSMSPluginReady(
                    pluginData.plugins.some((plugin) => (plugin.manifest.id === "official-sms-tencent" || plugin.manifest.id === "official-sms-aliyun") && (pluginData.states[plugin.manifest.id]?.platformAvailable ?? plugin.status === "enabled")),
                );
            })
            .catch((cause) => {
                if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : "读取短信渠道失败");
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        return () => controller.abort();
    }, [reloadKey]);

    useEffect(() => {
        const controller = new AbortController();
        setRecordsLoading(true);
        setRecordsError("");
        void listSMSRecords({ channelId: recordChannel || undefined, state: recordState || undefined, page: recordPage, size: recordSize }, controller.signal)
            .then((result) => {
                if (!controller.signal.aborted) setRecords(result);
            })
            .catch((cause) => {
                if (!controller.signal.aborted) {
                    setRecords(null);
                    setRecordsError(cause instanceof Error ? cause.message : "读取短信发送记录失败");
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) setRecordsLoading(false);
            });
        return () => controller.abort();
    }, [recordChannel, recordState, recordPage, recordSize, recordReloadKey]);

    const remove = (channel: SMSChannel) => {
        modal.confirm({
            title: "删除短信渠道？",
            content: `删除「${channel.name}」后，其场景模板不再可用。已产生的发送记录会保留，且必须先停用渠道。`,
            okText: "删除",
            cancelText: "取消",
            okButtonProps: { danger: true },
            onOk: async () => {
                try {
                    await deleteSMSChannel(channel.id);
                    message.success("短信渠道已删除");
                    reload();
                } catch (cause) {
                    message.error(cause instanceof Error ? cause.message : "删除短信渠道失败");
                }
            },
        });
    };

    const channelColumns: ColumnsType<SMSChannel> = [
        {
            title: "渠道",
            render: (_, channel) => (
                <div className="grid gap-1">
                    <span className="font-medium">{channel.name}</span>
                    <span className="font-mono text-xs text-foreground/40">{channel.id}</span>
                </div>
            ),
        },
        { title: "供应商", width: 100, render: (_, channel) => providerLabels[channel.provider] || channel.provider },
        {
            title: "签名 / SDK AppID",
            width: 220,
            render: (_, channel) => (
                <div className="grid gap-1 text-xs">
                    <span>{channel.signName}</span>
                    <span className="font-mono text-foreground/50">{channel.appId || "—"}</span>
                </div>
            ),
        },
        {
            title: "场景模板",
            width: 180,
            render: (_, channel) => (
                <div className="flex flex-wrap gap-1">
                    {channel.templates.length ? (
                        channel.templates.map((template) => <AdminStatusBadge key={template.purpose} label={smsPurposeLabels[template.purpose]} tone="info" title={`模板 ID ${template.templateId}`} />)
                    ) : (
                        <span className="text-foreground/40">未配置</span>
                    )}
                </div>
            ),
        },
        {
            title: "状态",
            width: 170,
            render: (_, channel) => (
                <div className="flex flex-wrap gap-1">
                    <AdminStatusBadge label={channel.enabled ? "已启用" : "已停用"} tone={channel.enabled ? "success" : "neutral"} />
                    <AdminStatusBadge label={channel.pluginEnabled ? "插件已启用" : "插件未启用"} tone={channel.pluginEnabled ? "info" : "warning"} />
                </div>
            ),
        },
        { title: "日限额", width: 90, render: (_, channel) => `${channel.dailyLimit} 条` },
        {
            title: "操作",
            width: 220,
            render: (_, channel) => (
                <AdminRowActions
                    primary={{ label: "编辑", icon: <Pencil className="size-3.5" />, onClick: () => setEditor({ open: true, channel }) }}
                    actions={[
                        { key: "test", label: "试发", icon: <Send className="size-3.5" />, disabled: !channel.enabled || !channel.pluginEnabled, onClick: () => setTestChannel(channel) },
                        { key: "delete", label: "删除", icon: <Trash2 className="size-3.5" />, danger: true, disabled: channel.enabled, onClick: () => remove(channel) },
                    ]}
                />
            ),
        },
    ];

    const recordColumns: ColumnsType<SMSRecord> = [
        { title: "时间", width: 165, render: (_, record) => <span className="font-mono text-xs">{dayjs(record.createdAt).format("YYYY-MM-DD HH:mm:ss")}</span> },
        { title: "手机号", width: 130, render: (_, record) => <span className="font-mono text-xs">{record.maskedPhone}</span> },
        { title: "场景", width: 130, render: (_, record) => recordPurposeLabel(record.purpose) },
        { title: "渠道", width: 160, render: (_, record) => `${record.channelName}（${providerLabels[record.provider] || record.provider}）` },
        { title: "受理状态", width: 110, render: (_, record) => <AdminStatusBadge label={recordStateMeta[record.state]?.label || record.state} tone={recordStateMeta[record.state]?.tone || "neutral"} /> },
        { title: "耗时", width: 80, render: (_, record) => `${record.durationMs} ms` },
        {
            title: "流水号 / 错误",
            render: (_, record) => (
                <span className="line-clamp-1 font-mono text-xs text-foreground/50" title={[record.requestId, record.messageId, record.errorCode].filter(Boolean).join(" · ")}>
                    {[record.requestId || record.messageId, record.errorCode].filter(Boolean).join(" · ") || "—"}
                </span>
            ),
        },
    ];

    const pluginReady = smsPluginReady ?? channels.some((channel) => channel.pluginEnabled);

    return (
        <div className="admin-settings-stack">
            {!loading && pluginReady === false ? (
                <AdminCallout tone="warning" title="短信插件还未启用">
                    短信渠道需要在插件管理中启用「腾讯云短信」或「阿里云短信」后才能启用和试发。前往 <Link to="/admin/plugins">插件管理</Link>。
                </AdminCallout>
            ) : null}
            {loadError ? (
                <AdminCallout
                    tone="error"
                    title="无法读取短信渠道"
                    action={
                        <Button size="small" onClick={reload}>
                            重试
                        </Button>
                    }
                >
                    {loadError}
                </AdminCallout>
            ) : null}

            <SettingsSectionCard
                icon={<MessageSquareText className="size-4" />}
                title="短信渠道"
                description="一个渠道对应一个供应商账号、签名和场景模板；验证码发送会按优先级选择已启用渠道。"
                status={{ label: `${channels.filter((channel) => channel.enabled).length}/${channels.length} 已启用`, color: channels.some((channel) => channel.enabled) ? "success" : "warning" }}
                layout="stacked"
                footer={
                    <div className="flex w-full items-center justify-between gap-3">
                        <span className="text-xs text-foreground/50">密钥只保存在服务端加密存储，不会回显；试发会产生真实费用。</span>
                        <div className="flex items-center gap-2">
                            <Button size="small" icon={<RefreshCw className="size-3.5" />} loading={loading} onClick={reload}>
                                刷新
                            </Button>
                            <Button size="small" type="primary" icon={<Plus className="size-3.5" />} onClick={() => setEditor({ open: true, channel: null })}>
                                新增渠道
                            </Button>
                        </div>
                    </div>
                }
            >
                {loading ? (
                    <Skeleton active paragraph={{ rows: 4 }} />
                ) : channels.length ? (
                    <AdminDataTable table={{ rowKey: "id", columns: channelColumns, dataSource: channels, pagination: false, size: "middle", scroll: { x: 1080 } }} />
                ) : (
                    <AdminEmpty
                        icon={ServerCog}
                        title="还没有短信渠道"
                        description="先配置腾讯云或阿里云的签名、SDK AppID、密钥和注册模板，再开启短信注册。"
                        action={
                            <Button type="primary" onClick={() => setEditor({ open: true, channel: null })}>
                                新增渠道
                            </Button>
                        }
                    />
                )}
            </SettingsSectionCard>

            <SettingsSectionCard icon={<Send className="size-4" />} title="发送记录" description="只保存脱敏手机号、受理状态和供应商流水号；不保存验证码与短信正文。" layout="stacked">
                <div className="grid gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <Select
                            value={recordChannel || "all"}
                            options={[{ value: "all", label: "全部渠道" }, ...channels.map((channel) => ({ value: channel.id, label: channel.name }))]}
                            onChange={(value) => {
                                setRecordChannel(value === "all" ? "" : value);
                                setRecordPage(1);
                            }}
                            ariaLabel="按渠道筛选"
                        />
                        <Select
                            value={recordState || "all"}
                            options={[
                                { value: "all", label: "全部状态" },
                                { value: "accepted", label: "已受理" },
                                { value: "rejected", label: "明确失败" },
                                { value: "unknown", label: "结果未知" },
                            ]}
                            onChange={(value) => {
                                setRecordState(value === "all" ? "" : value);
                                setRecordPage(1);
                            }}
                            ariaLabel="按状态筛选"
                        />
                        <Button size="small" icon={<RefreshCw className="size-3.5" />} loading={recordsLoading} onClick={() => setRecordReloadKey((value) => value + 1)}>
                            刷新
                        </Button>
                    </div>
                    {recordsError ? (
                        <AdminCallout tone="error" title="无法读取发送记录">
                            {recordsError}
                        </AdminCallout>
                    ) : null}
                    {recordsLoading && !records ? (
                        <Skeleton active paragraph={{ rows: 4 }} />
                    ) : (
                        <AdminDataTable
                            table={{
                                rowKey: "id",
                                columns: recordColumns,
                                dataSource: records?.items || [],
                                loading: recordsLoading,
                                pagination: false,
                                size: "middle",
                                scroll: { x: 1080 },
                                locale: { emptyText: <AdminEmpty title={recordChannel || recordState ? "没有符合筛选条件的记录" : "还没有短信发送记录"} description="试发和注册验证码发送都会记录到这里。" /> },
                            }}
                            footer={
                                records ? (
                                    <PaginationBar
                                        current={recordPage}
                                        pageSize={recordSize}
                                        total={records.total}
                                        onChange={(page, size) => {
                                            setRecordPage(page);
                                            setRecordSize(size);
                                        }}
                                    />
                                ) : null
                            }
                        />
                    )}
                </div>
            </SettingsSectionCard>

            {editor.open ? <SMSChannelEditor channel={editor.channel} onClose={() => setEditor({ open: false, channel: null })} onSaved={reload} /> : null}
            {testChannel ? <SMSTestModal channel={testChannel} onClose={() => setTestChannel(null)} /> : null}
        </div>
    );
}
