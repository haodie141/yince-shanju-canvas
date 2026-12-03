import { useMemo, type Dispatch, type SetStateAction } from "react";
import { Button, Segmented } from "antd";
import { Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ImageSettingsPanel } from "@/components/image-settings-panel";
import { ModelPicker } from "@/components/model-picker";
import type { CanvasTheme } from "@/lib/canvas-theme";
import { agentApprovalModel, agentApprovalModelSelection, agentMediaSettings, type AgentImageApproval } from "@/lib/canvas/agent-media-approval";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { preserveImageSettings } from "@/lib/media-settings";
import { parseImageParameters } from "@/lib/image-parameters";
import { resolveCompatibleModel, type ModelRequirements } from "@/lib/model-selection";
import type { AgentApprovalPreviewItem, AgentMediaBatchItemMode, AgentMediaModelSetting, AgentMediaSettings } from "@/services/api/agent";
import { PUBLIC_MODEL_CATALOG_ID, resolveModelRequestConfig, selectableModelsByCapability, useEffectiveConfig } from "@/stores/use-config-store";

const MAX_IMAGE_MODELS = 3;
const MAX_IMAGES_PER_MODEL = 3;

// 可编辑规格只使用顶层字段，扩展 JSON 保留其他已授权参数。
function approvalImageParameters(value?: string) {
    if (value === undefined) return undefined;
    try {
        const parsed = JSON.parse(value);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return value;
        return JSON.stringify(Object.fromEntries(Object.entries(parsed).filter(([name]) => !["size", "imageResolution", "quality"].includes(name))));
    } catch {
        return value;
    }
}

function imageModelRows(settings: AgentMediaSettings): AgentMediaModelSetting[] {
    const rows = settings.imageModels?.length ? settings.imageModels : [{ logicalModelId: settings.logicalModelId, channelId: settings.channelId, channelModelKey: settings.channelModelKey, count: 1 }];
    return rows.map((row) => ({ ...row, count: Math.max(1, Math.min(MAX_IMAGES_PER_MODEL, Number(row.count) || 1)) }));
}

function rowSelection(row: Pick<AgentMediaModelSetting, "logicalModelId" | "channelId" | "channelModelKey">) {
    return row.logicalModelId ? { logicalModelId: row.logicalModelId, channelId: undefined, channelModelKey: undefined } : { logicalModelId: undefined, channelId: row.channelId, channelModelKey: row.channelModelKey };
}

function isSingleImage(rows: AgentMediaModelSetting[]) {
    return rows.length === 1 && rows[0].count === 1;
}

export function CanvasAgentImageApprovalSettings({
    initial,
    value,
    onChange,
    theme,
    disabled,
    batch,
    batchItems,
}: {
    initial: AgentImageApproval;
    value?: AgentMediaSettings;
    onChange: Dispatch<SetStateAction<AgentMediaSettings | undefined>>;
    theme: CanvasTheme;
    disabled: boolean;
    /** 批量图片审批：启用逐条生成方式（单张/多模型候选）。 */
    batch?: boolean;
    batchItems?: AgentApprovalPreviewItem[];
}) {
    const { t } = useTranslation();
    const effective = useEffectiveConfig();
    const config = useMemo(() => ({ ...effective, channels: effective.channels.filter((channel) => channel.scope === "system" || channel.id === PUBLIC_MODEL_CATALOG_ID) }), [effective]);
    const settings = agentMediaSettings(value || initial);
    const rows = imageModelRows(settings);
    const isBatch = Boolean(batch && batchItems?.length);
    const defaultBatchMode = (item: AgentApprovalPreviewItem): "single" | "batch" => {
        if (item.batchMode === "single" || item.batchMode === "batch") return item.batchMode;
        // 人物资产最需要多方案对比，未保存过选择时默认候选；其余默认单张。
        return item.assetCategory === "character" || /角色|人物/.test(item.nodeTitle || "") ? "batch" : "single";
    };
    const currentBatchModes = (): AgentMediaBatchItemMode[] => {
        if (!isBatch) return [];
        return (batchItems || [])
            .filter((item) => Boolean(item.nodeId))
            .map((item) => {
                const saved = settings.batchItems?.find((entry) => entry.nodeId === item.nodeId);
                return { nodeId: item.nodeId!, mode: saved?.mode || defaultBatchMode(item) };
            });
    };
    const batchModes = currentBatchModes();
    const totalImages = rows.reduce((total, row) => total + row.count, 0);
    const batchCandidateCount = batchModes.filter((item) => item.mode === "batch").length;
    const batchSingleCount = batchModes.length - batchCandidateCount;
    const batchImageCount = batchCandidateCount * totalImages + batchSingleCount;
    const requirements: ModelRequirements = {
        capability: "image",
        input: { textCount: 1, imageCount: initial.referenceNodeIds.length, videoCount: 0, audioCount: 0, characterCount: 0 },
        imageSize: settings.size,
        options: { size: settings.size, ...(settings.quality ? { quality: settings.quality } : {}), count: 1 },
    };
    const rowSettings = (row: AgentMediaModelSetting): AgentMediaSettings => ({ ...settings, ...rowSelection(row) });
    const rowModel = (row: AgentMediaModelSetting) => agentApprovalModel(config, rowSettings(row));
    // 不同模型对画幅的表达不同（像素或比例），第二行起按目标模型能力适配共享规格。
    const rowSpecs = (row: AgentMediaModelSetting, shared: AgentMediaSettings) => {
        const target = agentApprovalModel(config, { ...shared, ...rowSelection(row) });
        const profile = target ? modelCapabilityConfigFor(config, target).image : undefined;
        if (!target || !profile) return {};
        const normalized = preserveImageSettings(
            profile,
            { size: shared.size, quality: shared.quality, imageResolution: shared.imageResolution, imageParameters: shared.imageParameters, count: "1" },
            resolveModelRequestConfig(config, target).interfaceType,
        );
        return {
            size: normalized.size,
            imageResolution: normalized.imageResolution,
            quality: normalized.quality,
            imageParameters: approvalImageParameters(normalized.imageParameters),
        };
    };
    const withRowSpecs = (inputRows: AgentMediaModelSetting[], shared: AgentMediaSettings) =>
        inputRows.map((row, index) => {
            // 第一行直接使用面板上的共享规格；其余模型各自适配，避免混用像素/比例。
            const { size: _size, imageResolution: _resolution, quality: _quality, imageParameters: _parameters, ...selection } = row;
            return index === 0 ? selection : { ...selection, ...rowSpecs(selection, shared) };
        });
    const usedModels = new Set(rows.map(rowModel).filter(Boolean));
    // 新增一行时默认选一个尚未使用的模型；只有一个可用模型时不允许重复添加。
    const addableModel = selectableModelsByCapability(config, "image").find((model) => !usedModels.has(model) && modelCapabilityConfigFor(config, model).image);
    const model = rowModel(rows[0]);
    const outputSettings = (shared: AgentMediaSettings, rowsWithSpecs: AgentMediaModelSetting[], modes?: AgentMediaBatchItemMode[]): AgentMediaSettings => ({
        ...shared,
        // 批量审批始终携带 imageModels，后端才能看到逐条模式；单条审批仍可退化为顶层模型。
        imageModels: isBatch ? rowsWithSpecs : isSingleImage(rowsWithSpecs) ? undefined : rowsWithSpecs,
        ...(isBatch ? { batchItems: modes || currentBatchModes() } : {}),
    });
    const emitRows = (nextRows: AgentMediaModelSetting[], base?: Partial<AgentMediaSettings>, modes?: AgentMediaBatchItemMode[]) => {
        if (disabled) return;
        const normalizedRows = nextRows.map((row) => ({ ...row, count: Math.max(1, Math.min(MAX_IMAGES_PER_MODEL, Number(row.count) || 1)) }));
        const { imageModels: _previousModels, batchItems: _previousBatchItems, ...previous } = agentMediaSettings(settings);
        const shared = { ...previous, ...(base || {}), ...rowSelection(normalizedRows[0]) } as AgentMediaSettings;
        const rowsWithSpecs = withRowSpecs(normalizedRows, shared);
        onChange(outputSettings(shared, rowsWithSpecs, modes));
    };
    const changeItemMode = (nodeId: string, mode: "single" | "batch") => {
        if (disabled || !isBatch) return;
        const modes = currentBatchModes().map((entry) => (entry.nodeId === nodeId ? { ...entry, mode } : entry));
        emitRows(rows, undefined, modes);
    };
    // AgentMediaSettings carries these hidden controls only in JSON. Promote
    // them before adaptation, then restore the target model's typed values.
    const modelSwitchSettings = (next: string): AgentMediaSettings | undefined => {
        const profile = modelCapabilityConfigFor(config, next).image;
        if (!profile) return undefined;
        const hidden = parseImageParameters(settings.imageParameters);
        const normalized = preserveImageSettings(
            profile,
            { ...settings, count: hidden.count === undefined ? undefined : String(hidden.count), transparentBackground: hidden.transparentBackground === undefined ? undefined : String(hidden.transparentBackground) },
            resolveModelRequestConfig(config, next).interfaceType,
        );
        let imageParameters = approvalImageParameters(normalized.imageParameters);
        try {
            const parameters = JSON.parse(imageParameters || "{}");
            if (parameters && typeof parameters === "object" && !Array.isArray(parameters)) {
                for (const name of ["count", "transparentBackground"] as const) {
                    const field = profile.parameters?.find((item) => item.name === name && item.enabled !== false);
                    // Malformed typed mirrors remain intact for strict validation.
                    if (field && !Object.hasOwn(parameters, name)) parameters[name] = name === "count" ? Number(normalized.count) : normalized.transparentBackground === "true";
                }
                imageParameters = JSON.stringify(parameters);
            }
        } catch {
            // Preserve invalid JSON so submission validation can report it.
        }
        return { ...agentApprovalModelSelection(config, next), size: normalized.size, imageResolution: normalized.imageResolution, imageParameters, quality: normalized.quality };
    };
    const changeRowModel = (index: number, next: string) => {
        if (disabled) return;
        if (index === 0) {
            const switched = modelSwitchSettings(next);
            if (!switched) return;
            emitRows(
                rows.map((row, rowIndex) => (rowIndex === 0 ? { ...row, ...rowSelection(switched) } : row)),
                switched,
            );
            return;
        }
        const selection = agentApprovalModelSelection(config, next);
        emitRows(rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...selection } : row)));
    };
    const changeRowCount = (index: number, count: number) => {
        emitRows(rows.map((row, rowIndex) => (rowIndex === index ? { ...row, count } : row)));
    };
    const addModelRow = () => {
        if (rows.length >= MAX_IMAGE_MODELS || !addableModel) return;
        const selection = agentApprovalModelSelection(config, addableModel);
        emitRows([...rows, { ...selection, count: 1 }]);
    };
    const removeModelRow = (index: number) => {
        if (rows.length <= 1) return;
        emitRows(rows.filter((_row, rowIndex) => rowIndex !== index));
    };
    const changeOption = (key: "quality" | "imageResolution" | "imageParameters" | "size" | "transparentBackground" | "count", next: string) => {
        if (disabled || (key !== "size" && key !== "quality" && key !== "imageResolution" && key !== "imageParameters")) return;
        // 尺寸选择器在同一事件中同时更新尺寸和分辨率，必须累积上一项更新。
        onChange((previous) => {
            const current = agentMediaSettings(previous || initial);
            const imageParameters = approvalImageParameters(key === "imageParameters" ? next : current.imageParameters);
            if (key === "imageParameters") return { ...current, imageParameters };
            const options = { size: current.size, imageResolution: current.imageResolution, quality: current.quality, [key]: next };
            const selected = resolveCompatibleModel(config, agentApprovalModel(config, current), { ...requirements, imageSize: options.size, options: { ...options, count: 1 } });
            const selection = agentApprovalModelSelection(config, selected || agentApprovalModel(config, current));
            // 修改共享规格时保留已选的多模型与张数，并让第一行跟随可能的兼容模型替换。
            const nextRows = imageModelRows(current).map((row, index) => (index === 0 ? { ...row, ...rowSelection(selection) } : row));
            const { imageModels: _previousModels, batchItems: _previousBatchItems, ...currentBase } = current;
            const shared = {
                ...currentBase,
                logicalModelId: selection.logicalModelId,
                channelId: selection.channelId,
                channelModelKey: selection.channelModelKey,
                ...options,
                imageParameters,
            } as AgentMediaSettings;
            const rowsWithSpecs = withRowSpecs(nextRows, shared);
            return outputSettings(shared, rowsWithSpecs, current.batchItems);
        });
    };
    return (
        <fieldset disabled={disabled} className="min-w-0 space-y-3 border-0 p-0" data-canvas-no-zoom data-canvas-wheel-scroll aria-label={t("canvasA.approval.imageSettings")}>
            <div className="space-y-2">
                <div className="text-xs" style={{ color: theme.node.muted }}>
                    {t("canvasA.approval.model")}
                </div>
                {rows.map((row, index) => (
                    <div key={index} className="flex min-w-0 items-center gap-2">
                        <div className="min-w-0 flex-1">
                            <ModelPicker
                                config={config}
                                capability="image"
                                value={rowModel(row)}
                                onChange={(next) => changeRowModel(index, next)}
                                requirements={requirements}
                                variant="creation"
                                fullWidth
                                showOptionPrices
                                placeholder={t("canvasA.approval.modelPlaceholder")}
                                popoverClassName="agent-model-picker-popover"
                                modelFilter={(candidate) => !rows.some((other, otherIndex) => otherIndex !== index && rowModel(other) === candidate)}
                            />
                        </div>
                        <Segmented
                            size="small"
                            value={row.count}
                            disabled={disabled}
                            options={[1, 2, 3].map((count) => ({ label: String(count), value: count }))}
                            onChange={(count) => changeRowCount(index, Number(count))}
                            aria-label={t("canvasA.approval.imagesPerModel")}
                        />
                        {rows.length > 1 ? <Button type="text" size="small" disabled={disabled} aria-label={t("canvasA.approval.removeModel")} icon={<X size={14} />} onClick={() => removeModelRow(index)} /> : null}
                    </div>
                ))}
                <div className="flex items-center justify-between gap-2">
                    <span className="text-xs" style={{ color: theme.node.muted }}>
                        {t("canvasA.approval.multiModelHint")}
                    </span>
                    {rows.length < MAX_IMAGE_MODELS ? (
                        <Button type="link" size="small" disabled={disabled || !addableModel} icon={<Plus size={14} />} onClick={addModelRow} className="shrink-0 px-0">
                            {t("canvasA.approval.addModel")}
                        </Button>
                    ) : null}
                </div>
                {!isBatch && totalImages > 1 ? (
                    <p className="text-xs" style={{ color: theme.node.text }}>
                        {t("canvasA.approval.imageTotal", { count: totalImages })}
                    </p>
                ) : null}
            </div>
            {isBatch ? (
                <div className="space-y-2">
                    <div className="text-xs" style={{ color: theme.node.muted }}>
                        {t("canvasA.approval.batchModeTitle")}
                    </div>
                    {batchItems?.map((item) => {
                        const nodeId = item.nodeId || "";
                        if (!nodeId) return null;
                        const mode = batchModes.find((entry) => entry.nodeId === nodeId)?.mode || defaultBatchMode(item);
                        return (
                            <div key={nodeId} className="flex min-w-0 items-center justify-between gap-2">
                                <span className="min-w-0 flex-1 truncate text-xs" title={item.nodeTitle || nodeId} style={{ color: theme.node.text }}>
                                    {item.nodeTitle || nodeId}
                                </span>
                                <Segmented
                                    size="small"
                                    value={mode}
                                    disabled={disabled}
                                    options={[
                                        { label: t("canvasA.approval.batchModeSingle"), value: "single" },
                                        { label: t("canvasA.approval.batchModeCandidate"), value: "batch" },
                                    ]}
                                    onChange={(value) => changeItemMode(nodeId, value as "single" | "batch")}
                                    aria-label={t("canvasA.approval.batchModeTitle")}
                                />
                            </div>
                        );
                    })}
                    <p className="text-xs" style={{ color: theme.node.muted }}>
                        {t("canvasA.approval.batchModeHint")}
                    </p>
                    <p className="text-xs" style={{ color: theme.node.text }}>
                        {t("canvasA.approval.batchModeTotal", { count: batchImageCount, batchCount: batchCandidateCount, singleCount: batchSingleCount })}
                    </p>
                </div>
            ) : null}
            {model ? (
                <ImageSettingsPanel
                    config={{ ...config, model, imageModel: model, size: settings.size, imageResolution: settings.imageResolution || "auto", imageParameters: settings.imageParameters, quality: settings.quality, count: "1" }}
                    onConfigChange={changeOption}
                    theme={theme}
                    showTitle={false}
                    showCount={false}
                    showTransparent={false}
                    className="min-w-0 space-y-3"
                />
            ) : (
                <p className="text-xs" style={{ color: theme.node.muted }}>
                    {t("canvasA.approval.modelUnavailable")}
                </p>
            )}
            <p className="text-xs" style={{ color: theme.node.text }}>
                {t("canvasA.approval.spec", { spec: [settings.size, settings.imageResolution && settings.imageResolution !== "auto" ? settings.imageResolution : "", settings.quality].filter(Boolean).join(" · ") })}
            </p>
            <p className="text-xs" style={{ color: theme.node.muted }}>
                {t(isBatch ? "canvasA.approval.batchModeNote" : "canvasA.approval.note")}
            </p>
        </fieldset>
    );
}
