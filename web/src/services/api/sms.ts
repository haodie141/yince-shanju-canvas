import { compactApiParams, http } from "./request";

export type SMSProvider = "aliyun" | "tencent";
export type SMSTemplatePurpose = "login" | "register" | "bind";
export type SMSParameterValue = "code" | "minutes";
export type SMSTemplateParameter = {
    /** 腾讯云必须按 "0"、"1" 顺序；阿里云使用模板里的变量名。 */
    name: string;
    value: SMSParameterValue;
};
export type SMSTemplate = {
    purpose: SMSTemplatePurpose;
    templateId: string;
    parameters: SMSTemplateParameter[];
};
export type SMSChannel = {
    id: string;
    name: string;
    provider: SMSProvider;
    enabled: boolean;
    priority: number;
    dailyLimit: number;
    signName: string;
    appId: string;
    version: number;
    createdAt: string;
    updatedAt: string;
    templates: SMSTemplate[];
    hasCredentials: boolean;
    pluginEnabled: boolean;
};
export type SMSChannelInput = {
    name: string;
    provider: SMSProvider;
    enabled: boolean;
    priority: number;
    dailyLimit: number;
    signName: string;
    appId: string;
    accessId?: string;
    accessKey?: string;
    templates: SMSTemplate[];
    version: number;
};
export type SMSRecord = {
    id: string;
    channelId: string;
    channelName: string;
    provider: SMSProvider;
    purpose: string;
    maskedPhone: string;
    state: "accepted" | "rejected" | "unknown";
    requestId: string;
    messageId: string;
    errorCode: string;
    durationMs: number;
    createdAt: string;
    updatedAt: string;
};
export type SMSRecordPage = { items: SMSRecord[]; total: number };

export const smsPurposeLabels: Record<SMSTemplatePurpose, string> = {
    register: "注册验证码",
    login: "登录验证码",
    bind: "绑定手机号",
};

export const listSMSChannels = (signal?: AbortSignal) => http.get<SMSChannel[]>("/admin/sms/channels", { signal });

export const saveSMSChannel = (id: string | null, input: SMSChannelInput) => (id ? http.put<SMSChannel>(`/admin/sms/channels/${id}`, input) : http.post<SMSChannel>("/admin/sms/channels", input));

export const deleteSMSChannel = (id: string) => http.delete<{ deleted: boolean }>(`/admin/sms/channels/${id}`);

export const testSMSChannel = (id: string, input: { phone: string; purpose: SMSTemplatePurpose }) => http.post<SMSRecord>(`/admin/sms/channels/${id}/test`, input);

export const listSMSRecords = (params: { channelId?: string; state?: string; page: number; size: number }, signal?: AbortSignal) => http.get<SMSRecordPage>("/admin/sms/records", { params: compactApiParams(params), signal });
