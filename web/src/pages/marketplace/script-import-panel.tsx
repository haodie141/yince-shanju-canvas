import { App, Button, Checkbox, Input, InputNumber, Pagination, Segmented, Select, Tag } from "antd";
import { AlertTriangle, ChevronDown, FileText, Globe2, ImagePlus, LayoutList, ScrollText, Search, Trash2, Upload, Users, Wand2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { AppModal } from "@/components/ui/product/app-modal";
import {
    rebuildChapterBlocks,
    parseScriptTxt,
    scriptImportSummary,
    scriptScopeSummary,
    scriptSourceHash,
    type ScriptBundle,
    type ScriptChapter,
    type ScriptChapterSelection,
    type ScriptImportSummary,
    type ScriptScope,
    type ScriptShot,
    type ScriptWorldItem,
} from "@/lib/marketplace/script-import";
import { resourceIdFromStorageKey, resourceFileUrl, uploadResourceFile } from "@/services/api/resources";
import { useAssetStore, type ImageAsset } from "@/stores/use-asset-store";

export type ScriptDraft = { bundle: ScriptBundle; scope: ScriptScope };

type ScriptDraftEditorProps = {
    draft?: ScriptDraft;
    issues: string[];
    onChange: (draft: ScriptDraft, issues: string[]) => void;
};

type EditorSection = "info" | "body" | "outline" | "characters" | "world";
type ScopeTab = "chapters" | "outline" | "characters" | "world";

const SECTION_ITEMS: Array<{ key: EditorSection; label: string; icon: typeof ScrollText }> = [
    { key: "info", label: "作品信息", icon: FileText },
    { key: "body", label: "正文", icon: ScrollText },
    { key: "outline", label: "大纲", icon: LayoutList },
    { key: "characters", label: "角色", icon: Users },
    { key: "world", label: "世界设定", icon: Globe2 },
];

const WORLD_KIND_OPTIONS = [
    { value: "worldview", label: "世界观" },
    { value: "scene", label: "场景" },
    { value: "prop", label: "道具" },
    { value: "relation", label: "人物关系" },
];

const CHAPTER_PAGE_SIZE = 10;

function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

function countChapterWords(text: string) {
    return text.replace(/\s/g, "").length;
}

function chapterTitle(chapter: ScriptChapter) {
    const title = chapter.title?.trim() || "未命名";
    if (chapter.number > 0 && !title.includes(`第${chapter.number}集`)) return `第${chapter.number}集：${title}`;
    return title;
}

function blockLabel(block: { id: string; text: string }, index: number) {
    const text = block.text.replace(/\s+/g, " ").trim();
    return `段落 ${index + 1} · ${text.slice(0, 24)}${text.length > 24 ? "…" : ""}`;
}

function issuesWith(current: string[], message: string) {
    if (!message || current.includes(message)) return current;
    return [...current, message];
}

/** 发布页顶部：TXT 选择/拖放、识别摘要、结构化编辑与公开试读范围。 */
export function ScriptDraftEditor({ draft, issues, onChange }: ScriptDraftEditorProps) {
    const { message, modal } = App.useApp();
    const fileRef = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [dragging, setDragging] = useState(false);
    const [section, setSection] = useState<EditorSection>("info");
    const [scopeOpen, setScopeOpen] = useState(false);
    const [scopeTab, setScopeTab] = useState<ScopeTab>("chapters");
    const [expandedChapters, setExpandedChapters] = useState<Record<string, boolean>>({});
    const [expandedOutline, setExpandedOutline] = useState<Record<string, boolean>>({});

    const bundle = draft?.bundle;
    const scope = draft?.scope;
    const summary: ScriptImportSummary | null = bundle ? scriptImportSummary(bundle) : null;
    const publicSummary = bundle && scope ? scriptScopeSummary(bundle, scope) : null;

    const openScope = (tab: ScopeTab) => {
        setScopeTab(tab);
        setScopeOpen(true);
    };

    const applyDraft = (nextDraft: ScriptDraft, nextIssues: string[]) => onChange(nextDraft, nextIssues);

    const readAndParse = async (file: File) => {
        if (!file.name.toLowerCase().endsWith(".txt") && file.type && !file.type.startsWith("text/")) {
            modal.warning({ title: "请选择 TXT 文件", content: "剧本导入只接受 .txt 文本文件。" });
            return;
        }
        setBusy(true);
        try {
            const raw = await file.text();
            if (!raw.trim()) {
                modal.warning({ title: "文件为空", content: "没有识别到内容；可先保存空草稿，或换一个 TXT 文件。" });
            }
            const hash = scriptSourceHash(raw);
            if (bundle && hash === bundle.sourceHash) {
                message.info("文件内容与当前草稿相同，已保留你的修改");
                return;
            }
            const parsed = parseScriptTxt(raw, file.name, hash, draft ? { bundle: draft.bundle, scope: draft.scope } : undefined);
            const nextDraft = { bundle: parsed.bundle, scope: parsed.reconciledScope || { ...EMPTY_SCOPE } };
            const nextIssues = parsed.issues || [];
            if (draft) {
                const previous = draft.bundle;
                const previousChapters = new Set(previous.chapters.map((item) => item.id));
                const nextChapters = new Set(parsed.bundle.chapters.map((item) => item.id));
                const added = parsed.bundle.chapters.filter((item) => !previousChapters.has(item.id)).length;
                const removed = previous.chapters.filter((item) => !nextChapters.has(item.id)).length;
                const changed = parsed.bundle.chapters.filter((item) => {
                    const old = previous.chapters.find((entry) => entry.id === item.id);
                    return old && old.text.replace(/\s/g, "") !== item.text.replace(/\s/g, "");
                }).length;
                const affectedPublic = Object.keys(draft.scope.chapters).filter((id) => !nextDraft.scope.chapters[id]).length;
                modal.confirm({
                    title: "检测到不同文件，确认替换当前草稿？",
                    width: 560,
                    content: (
                        <div className="market-script-reimport">
                            <p>
                                {file.name} · 新增 {added} 章 / 调整 {changed} 章 / 可能移除 {removed} 章 / 受影响公开条目 {affectedPublic} 个
                            </p>
                            <p className="market-field-hint">保留稳定条目标识与已绑定配图；取消则保留当前原稿。</p>
                            {nextIssues.length ? (
                                <ul>
                                    {nextIssues.map((issue) => (
                                        <li key={issue}>{issue}</li>
                                    ))}
                                </ul>
                            ) : null}
                        </div>
                    ),
                    okText: "使用新解析",
                    cancelText: "保留原稿",
                    onOk: () => {
                        applyDraft(nextDraft, nextIssues);
                        message.success(`已更新草稿：${parsed.summary.chapters} 集正文 · ${parsed.summary.outlineEpisodes} 集大纲 · ${parsed.summary.shots} 个分镜`);
                    },
                });
                return;
            }
            applyDraft(nextDraft, nextIssues);
            message.success(`识别完成：${parsed.summary.chapters} 集正文 · ${parsed.summary.outlineEpisodes} 集大纲 · ${parsed.summary.shots} 个分镜`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "TXT 读取失败，请重试");
        } finally {
            setBusy(false);
            if (fileRef.current) fileRef.current.value = "";
        }
    };

    const updateBundle = (mutator: (target: ScriptBundle) => void, nextIssues = issues) => {
        if (!bundle || !scope) return;
        const nextBundle = clone(bundle);
        mutator(nextBundle);
        applyDraft({ bundle: nextBundle, scope }, nextIssues);
    };

    const updateScope = (mutator: (target: ScriptScope) => void) => {
        if (!bundle || !scope) return;
        const nextScope = clone(scope);
        mutator(nextScope);
        applyDraft({ bundle, scope: nextScope }, issues);
    };

    const setChapterSelection = (chapter: ScriptChapter, mode: "hidden" | "full" | "fragment", startBlockId?: string, endBlockId?: string) => {
        if (!bundle || !scope) return;
        const nextScope = clone(scope);
        if (mode === "hidden") {
            delete nextScope.chapters[chapter.id];
        } else if (mode === "full") {
            nextScope.chapters[chapter.id] = { mode: "full" };
        } else {
            const start = blockIndex(chapter, startBlockId) >= 0 ? startBlockId : chapter.blocks[0]?.id;
            const end = blockIndex(chapter, endBlockId) >= 0 ? endBlockId : chapter.blocks[chapter.blocks.length - 1]?.id;
            const startIndex = blockIndex(chapter, start);
            const endIndex = blockIndex(chapter, end);
            if (startIndex < 0 || endIndex < startIndex) {
                message.error("片段起点必须早于终点");
                return;
            }
            nextScope.chapters[chapter.id] = { mode: "fragment", startBlockId: start, endBlockId: end };
        }
        applyDraft({ bundle, scope: nextScope }, issues);
    };

    const toggleInList = (list: string[], id: string, checked: boolean) => (checked ? Array.from(new Set([...list, id])) : list.filter((item) => item !== id));

    const renderImageField = (item: { id: string; name: string; imageResourceId?: string }, isPublic: boolean, imagePublic: boolean, onChangeImage: (resourceId: string) => void, onToggleImagePublic: (checked: boolean) => void) => (
        <ScriptImageField itemName={item.name} resourceId={item.imageResourceId} canPublic={isPublic} publicSelected={imagePublic} onChangeResource={(resourceId) => onChangeImage(resourceId)} onTogglePublic={(checked) => onToggleImagePublic(checked)} />
    );

    if (!bundle || !scope) {
        return (
            <section className="market-panel market-script-import">
                <div className="market-panel-head">
                    <h2>剧本 TXT 一键导入</h2>
                </div>
                <div
                    className={`market-script-drop${dragging ? " is-dragging" : ""}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => fileRef.current?.click()}
                    onDragOver={(event) => {
                        event.preventDefault();
                        setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(event) => {
                        event.preventDefault();
                        setDragging(false);
                        const file = event.dataTransfer.files?.[0];
                        if (file) void readAndParse(file);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") fileRef.current?.click();
                    }}
                >
                    <Upload className="size-7" aria-hidden />
                    <strong>选择或拖入剧本 TXT</strong>
                    <span>支持 UTF-8 / BOM / CRLF；按「剧本策划、大纲、角色设定、世界设定、正文」自动识别并生成可编辑草稿。</span>
                    <Button
                        type="primary"
                        loading={busy}
                        icon={<Wand2 className="size-4" />}
                        onClick={(event) => {
                            event.stopPropagation();
                            fileRef.current?.click();
                        }}
                    >
                        上传 TXT 并识别
                    </Button>
                </div>
                <input
                    ref={fileRef}
                    type="file"
                    accept=".txt,text/plain"
                    hidden
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void readAndParse(file);
                    }}
                />
                <p className="market-field-hint">也可以继续使用下方「旧版文本」手动填写完整剧本、大纲、角色与世界设定。</p>
            </section>
        );
    }

    return (
        <section className="market-panel market-script-import">
            <div className="market-panel-head">
                <h2>剧本 TXT 一键导入</h2>
                <div className="flex flex-wrap items-center gap-2">
                    {summary ? <Tag color="blue">{bundle.sourceName || "未命名.txt"}</Tag> : null}
                    <Button size="small" icon={<Upload className="size-3.5" />} loading={busy} onClick={() => fileRef.current?.click()}>
                        重新导入
                    </Button>
                    <Button size="small" onClick={() => openScope("chapters")}>
                        管理公开范围
                    </Button>
                </div>
            </div>
            <input
                ref={fileRef}
                type="file"
                accept=".txt,text/plain"
                hidden
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void readAndParse(file);
                }}
            />
            <div
                className={`market-script-drop is-compact${dragging ? " is-dragging" : ""}`}
                onDragOver={(event) => {
                    event.preventDefault();
                    setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                    event.preventDefault();
                    setDragging(false);
                    const file = event.dataTransfer.files?.[0];
                    if (file) void readAndParse(file);
                }}
            >
                <FileText className="size-4" aria-hidden />
                <span className="truncate">{bundle.sourceName}</span>
                <span className="market-field-hint">
                    {summary?.chapters ?? 0} 集正文 · {summary?.outlineEpisodes ?? 0} 集大纲 · {summary?.shots ?? 0} 个分镜 · {summary?.characters ?? 0} 个角色 · {summary?.scenes ?? 0} 个场景
                </span>
                {summary?.needsReview ? <Tag color="gold">待核对 {summary.needsReview}</Tag> : null}
                <span className="market-field-hint">拖入新文件会先显示差异</span>
            </div>
            <div className="market-script-counts" aria-label="识别结果">
                {[
                    { key: "body" as EditorSection, label: "集正文", value: summary?.chapters ?? 0 },
                    { key: "outline" as EditorSection, label: "集大纲", value: summary?.outlineEpisodes ?? 0 },
                    { key: "body" as EditorSection, label: "分镜", value: summary?.shots ?? 0 },
                    { key: "characters" as EditorSection, label: "角色", value: summary?.characters ?? 0 },
                    { key: "world" as EditorSection, label: "场景", value: summary?.scenes ?? 0 },
                    { key: "world" as EditorSection, label: "道具", value: summary?.props ?? 0 },
                    { key: "world" as EditorSection, label: "关系", value: summary?.relations ?? 0 },
                ].map((item) => (
                    <button key={`${item.key}-${item.label}`} type="button" className="market-script-count" onClick={() => setSection(item.key)}>
                        <strong>{item.value}</strong>
                        <span>{item.label}</span>
                    </button>
                ))}
            </div>
            {bundle.warnings.length || issues.length || bundle.unrecognizedLines.length ? (
                <div className="market-script-diagnostics">
                    {issues.length ? (
                        <div className="market-script-diagnostic is-warn">
                            <AlertTriangle className="size-4" aria-hidden />
                            <span>公开范围需重新确认：</span>
                            <ul>
                                {issues.map((issue) => (
                                    <li key={issue}>{issue}</li>
                                ))}
                            </ul>
                        </div>
                    ) : null}
                    {bundle.warnings.length ? (
                        <div className="market-script-diagnostic">
                            <AlertTriangle className="size-4" aria-hidden />
                            <ul>
                                {bundle.warnings.map((warning) => (
                                    <li key={warning}>{warning}</li>
                                ))}
                            </ul>
                        </div>
                    ) : null}
                    {bundle.unrecognizedLines.length ? (
                        <details className="market-script-unrecognized">
                            <summary>{bundle.unrecognizedLines.length} 行未归属内容已保留，可逐行核对</summary>
                            <ul>
                                {bundle.unrecognizedLines.slice(0, 80).map((line, index) => (
                                    <li key={`${line.section}-${line.line}-${index}`}>
                                        <span>
                                            第 {line.line} 行 · {line.section}
                                        </span>
                                        <code>{line.text.trim().slice(0, 120)}</code>
                                    </li>
                                ))}
                            </ul>
                        </details>
                    ) : null}
                </div>
            ) : null}
            <div className="market-script-editor-layout">
                <nav className="market-script-editor-nav" aria-label="剧本内容分区">
                    {SECTION_ITEMS.map((item) => {
                        const Icon = item.icon;
                        return (
                            <button key={item.key} type="button" aria-current={section === item.key} className="market-script-editor-tab" onClick={() => setSection(item.key)}>
                                <Icon className="size-4" aria-hidden />
                                {item.label}
                            </button>
                        );
                    })}
                </nav>
                <div className="market-script-editor-main">
                    {section === "info" ? (
                        <div className="market-fields">
                            <div className="market-form-grid-2">
                                <label className="market-field">
                                    <span className="market-field-label">剧本名称</span>
                                    <Input
                                        value={bundle.planning.scriptName}
                                        placeholder="识别为空的字段可手动补充"
                                        onChange={(event) =>
                                            updateBundle((target) => {
                                                target.planning.scriptName = event.target.value;
                                            })
                                        }
                                    />
                                </label>
                                <label className="market-field">
                                    <span className="market-field-label">一句话卖点</span>
                                    <Input
                                        value={bundle.planning.oneLine}
                                        onChange={(event) =>
                                            updateBundle((target) => {
                                                target.planning.oneLine = event.target.value;
                                            })
                                        }
                                    />
                                </label>
                            </div>
                            <label className="market-field">
                                <span className="market-field-label">故事大纲</span>
                                <Input.TextArea
                                    rows={6}
                                    value={bundle.planning.outline}
                                    onChange={(event) =>
                                        updateBundle((target) => {
                                            target.planning.outline = event.target.value;
                                        })
                                    }
                                />
                            </label>
                            <div className="market-script-public-flags">
                                <label>
                                    <Checkbox
                                        checked={scope.planningPublic}
                                        onChange={(event) =>
                                            updateScope((target) => {
                                                target.planningPublic = event.target.checked;
                                            })
                                        }
                                    >
                                        公开剧本名称与一句话卖点
                                    </Checkbox>
                                </label>
                                <label>
                                    <Checkbox
                                        checked={scope.storyOutlinePublic}
                                        onChange={(event) =>
                                            updateScope((target) => {
                                                target.storyOutlinePublic = event.target.checked;
                                            })
                                        }
                                    >
                                        公开故事大纲正文
                                    </Checkbox>
                                </label>
                            </div>
                            <p className="market-field-hint">封面、作品标题与简介在「基本信息」中填写；买家未购买时只看到这里勾选公开的内容。</p>
                        </div>
                    ) : null}
                    {section === "body" ? (
                        <div className="market-script-block-editor">
                            <div className="market-script-block-head">
                                <div>
                                    <strong>正文</strong>
                                    <span className="market-field-hint">
                                        {bundle.chapters.length} 集 · 已公开 {publicSummary?.selectedChapters ?? 0} 集
                                    </span>
                                </div>
                                <Button size="small" type="primary" ghost onClick={() => openScope("chapters")}>
                                    管理公开范围
                                </Button>
                            </div>
                            {bundle.chapters.length === 0 ? <p className="market-field-hint">没有识别到正文；可在下方「旧版文本」手填完整剧本，或重新导入 TXT。</p> : null}
                            {bundle.chapters.map((chapter) => {
                                const selection = scope.chapters[chapter.id];
                                const expanded = Boolean(expandedChapters[chapter.id]);
                                return (
                                    <article key={chapter.id} className="market-script-chapter">
                                        <div className="market-script-chapter-head">
                                            <button type="button" className="market-script-chapter-toggle" onClick={() => setExpandedChapters((current) => ({ ...current, [chapter.id]: !expanded }))}>
                                                <ChevronDown className={expanded ? "size-4 rotate-180 transition-transform" : "size-4 transition-transform"} aria-hidden />
                                                <strong>{chapterTitle(chapter)}</strong>
                                            </button>
                                            <div className="flex flex-wrap items-center gap-2">
                                                {chapter.needsReview ? <Tag color="gold">待核对</Tag> : null}
                                                <span className="market-field-hint">
                                                    {chapter.wordCount} 字 · {chapter.shots.length} 分镜
                                                </span>
                                                <Select
                                                    size="small"
                                                    aria-label={`${chapterTitle(chapter)}公开范围`}
                                                    value={selection?.mode || "hidden"}
                                                    options={[
                                                        { value: "hidden", label: "不公开" },
                                                        { value: "full", label: "整章试读" },
                                                        { value: "fragment", label: "指定片段" },
                                                    ]}
                                                    onChange={(mode) => setChapterSelection(chapter, mode as "hidden" | "full" | "fragment", selection?.startBlockId, selection?.endBlockId)}
                                                />
                                            </div>
                                        </div>
                                        {selection?.mode === "fragment" ? (
                                            <div className="market-script-fragment-picker">
                                                <Select
                                                    size="small"
                                                    aria-label="试读片段起点"
                                                    value={selection.startBlockId || chapter.blocks[0]?.id}
                                                    options={chapter.blocks.map((block, index) => ({ value: block.id, label: blockLabel(block, index) }))}
                                                    onChange={(value) => setChapterSelection(chapter, "fragment", value, selection.endBlockId)}
                                                />
                                                <span>至</span>
                                                <Select
                                                    size="small"
                                                    aria-label="试读片段终点"
                                                    value={selection.endBlockId || chapter.blocks[chapter.blocks.length - 1]?.id}
                                                    options={chapter.blocks.map((block, index) => ({ value: block.id, label: blockLabel(block, index) }))}
                                                    onChange={(value) => setChapterSelection(chapter, "fragment", selection.startBlockId, value)}
                                                />
                                            </div>
                                        ) : null}
                                        {expanded ? (
                                            <>
                                                <Input
                                                    value={chapter.title}
                                                    aria-label={`${chapterTitle(chapter)}标题`}
                                                    onChange={(event) =>
                                                        updateBundle((target) => {
                                                            const item = target.chapters.find((entry) => entry.id === chapter.id);
                                                            if (item) item.title = event.target.value;
                                                        })
                                                    }
                                                />
                                                <Input.TextArea
                                                    rows={8}
                                                    value={chapter.text}
                                                    onChange={(event) => {
                                                        const text = event.target.value;
                                                        const nextBundle = clone(bundle);
                                                        const target = nextBundle.chapters.find((entry) => entry.id === chapter.id);
                                                        if (!target) return;
                                                        target.text = text;
                                                        target.blocks = rebuildChapterBlocks(target.blocks, text);
                                                        target.wordCount = countChapterWords(text);
                                                        target.needsReview = true;
                                                        const nextScope = clone(scope);
                                                        delete nextScope.chapters[chapter.id];
                                                        onChange({ bundle: nextBundle, scope: nextScope }, issuesWith(issues, `第${chapter.number || "?"}集正文已修改，公开试读选择已取消，请重新确认`));
                                                    }}
                                                />
                                                {chapter.shots.length ? <ShotPreview shots={chapter.shots} /> : null}
                                            </>
                                        ) : null}
                                    </article>
                                );
                            })}
                        </div>
                    ) : null}
                    {section === "outline" ? (
                        <div className="market-script-block-editor">
                            <div className="market-script-block-head">
                                <strong>大纲</strong>
                                <span className="market-field-hint">
                                    {bundle.outlineEpisodes.length} 集 · {bundle.outlineNodes.length} 个剧情节点 · 已公开 {publicSummary?.selectedOutlineEpisodes ?? 0} 集
                                </span>
                                <Button size="small" onClick={() => openScope("outline")}>
                                    批量管理大纲
                                </Button>
                            </div>
                            {bundle.outlineEpisodes.length === 0 && bundle.outlineNodes.length === 0 ? <p className="market-field-hint">没有识别到大纲条目，可重新导入或在「作品信息」补充故事大纲。</p> : null}
                            {bundle.outlineEpisodes.map((episode) => {
                                const expanded = Boolean(expandedOutline[episode.id]);
                                return (
                                    <article key={episode.id} className="market-script-chapter">
                                        <div className="market-script-chapter-head">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Checkbox
                                                    checked={scope.outlineEpisodes.includes(episode.id)}
                                                    onChange={(event) =>
                                                        updateScope((target) => {
                                                            target.outlineEpisodes = toggleInList(target.outlineEpisodes, episode.id, event.target.checked);
                                                        })
                                                    }
                                                >
                                                    公开
                                                </Checkbox>
                                                {episode.needsReview ? <Tag color="gold">待核对</Tag> : null}
                                            </div>
                                            <button type="button" className="market-script-chapter-toggle" onClick={() => setExpandedOutline((current) => ({ ...current, [episode.id]: !expanded }))}>
                                                <ChevronDown className={expanded ? "size-4 rotate-180 transition-transform" : "size-4 transition-transform"} aria-hidden />
                                                <strong>{episode.number > 0 ? `第${episode.number}集：${episode.title}` : episode.title}</strong>
                                            </button>
                                        </div>
                                        {expanded ? (
                                            <>
                                                <Input
                                                    value={episode.title}
                                                    onChange={(event) =>
                                                        updateBundle((target) => {
                                                            const item = target.outlineEpisodes.find((entry) => entry.id === episode.id);
                                                            if (item) item.title = event.target.value;
                                                        })
                                                    }
                                                />
                                                <Input.TextArea
                                                    rows={4}
                                                    value={episode.text}
                                                    onChange={(event) =>
                                                        updateBundle((target) => {
                                                            const item = target.outlineEpisodes.find((entry) => entry.id === episode.id);
                                                            if (item) item.text = event.target.value;
                                                        })
                                                    }
                                                />
                                            </>
                                        ) : null}
                                    </article>
                                );
                            })}
                            {bundle.outlineNodes.map((node) => {
                                const expanded = Boolean(expandedOutline[node.id]);
                                return (
                                    <article key={node.id} className="market-script-chapter">
                                        <div className="market-script-chapter-head">
                                            <Checkbox
                                                checked={scope.outlineNodes.includes(node.id)}
                                                onChange={(event) =>
                                                    updateScope((target) => {
                                                        target.outlineNodes = toggleInList(target.outlineNodes, node.id, event.target.checked);
                                                    })
                                                }
                                            >
                                                公开
                                            </Checkbox>
                                            <button type="button" className="market-script-chapter-toggle" onClick={() => setExpandedOutline((current) => ({ ...current, [node.id]: !expanded }))}>
                                                <ChevronDown className={expanded ? "size-4 rotate-180 transition-transform" : "size-4 transition-transform"} aria-hidden />
                                                <strong>{node.title}</strong>
                                            </button>
                                        </div>
                                        {expanded ? (
                                            <>
                                                <Input
                                                    value={node.title}
                                                    onChange={(event) =>
                                                        updateBundle((target) => {
                                                            const item = target.outlineNodes.find((entry) => entry.id === node.id);
                                                            if (item) item.title = event.target.value;
                                                        })
                                                    }
                                                />
                                                <Input.TextArea
                                                    rows={4}
                                                    value={node.text}
                                                    onChange={(event) =>
                                                        updateBundle((target) => {
                                                            const item = target.outlineNodes.find((entry) => entry.id === node.id);
                                                            if (item) item.text = event.target.value;
                                                        })
                                                    }
                                                />
                                            </>
                                        ) : null}
                                    </article>
                                );
                            })}
                        </div>
                    ) : null}
                    {section === "characters" ? (
                        <div className="market-script-block-editor">
                            <div className="market-script-block-head">
                                <strong>角色</strong>
                                <span className="market-field-hint">
                                    {bundle.characters.length} 个 · 已公开 {publicSummary?.selectedCharacters ?? 0} 个 · 配图 {publicSummary?.selectedCharacterImages ?? 0} 张
                                </span>
                                <Button size="small" onClick={() => openScope("characters")}>
                                    批量管理角色
                                </Button>
                            </div>
                            {bundle.characters.length === 0 ? <p className="market-field-hint">没有识别到角色设定；可重新导入 TXT。</p> : null}
                            {bundle.characters.map((character) => (
                                <article key={character.id} className="market-script-card">
                                    <div className="market-script-card-main">
                                        <div className="market-script-card-fields">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Checkbox
                                                    checked={scope.characters.includes(character.id)}
                                                    onChange={(event) => {
                                                        const checked = event.target.checked;
                                                        updateScope((target) => {
                                                            target.characters = toggleInList(target.characters, character.id, checked);
                                                            if (!checked) target.characterImages = target.characterImages.filter((id) => id !== character.id);
                                                        });
                                                    }}
                                                >
                                                    公开
                                                </Checkbox>
                                                <span className="market-field-hint">{character.role || "未标注定位"}</span>
                                            </div>
                                            <div className="market-form-grid-2">
                                                <Input
                                                    value={character.name}
                                                    aria-label="角色名"
                                                    onChange={(event) =>
                                                        updateBundle((target) => {
                                                            const item = target.characters.find((entry) => entry.id === character.id);
                                                            if (item) item.name = event.target.value;
                                                        })
                                                    }
                                                />
                                                <Input
                                                    value={character.role}
                                                    placeholder="定位 / 身份"
                                                    onChange={(event) =>
                                                        updateBundle((target) => {
                                                            const item = target.characters.find((entry) => entry.id === character.id);
                                                            if (item) item.role = event.target.value;
                                                        })
                                                    }
                                                />
                                            </div>
                                            <Input.TextArea
                                                rows={4}
                                                value={character.description}
                                                onChange={(event) =>
                                                    updateBundle((target) => {
                                                        const item = target.characters.find((entry) => entry.id === character.id);
                                                        if (item) item.description = event.target.value;
                                                    })
                                                }
                                            />
                                        </div>
                                        {renderImageField(
                                            character,
                                            scope.characters.includes(character.id),
                                            scope.characterImages.includes(character.id),
                                            (resourceId) =>
                                                updateBundle((target) => {
                                                    const item = target.characters.find((entry) => entry.id === character.id);
                                                    if (item) item.imageResourceId = resourceId;
                                                }),
                                            (checked) =>
                                                updateScope((target) => {
                                                    target.characterImages = toggleInList(target.characterImages, character.id, checked);
                                                }),
                                        )}
                                    </div>
                                </article>
                            ))}
                        </div>
                    ) : null}
                    {section === "world" ? (
                        <div className="market-script-block-editor">
                            <div className="market-script-block-head">
                                <strong>世界设定</strong>
                                <span className="market-field-hint">
                                    {bundle.worldItems.length} 条 · 已公开 {publicSummary?.selectedWorldItems ?? 0} 条 · 配图 {publicSummary?.selectedWorldImages ?? 0} 张
                                </span>
                                <Button size="small" onClick={() => openScope("world")}>
                                    批量管理设定
                                </Button>
                            </div>
                            {bundle.worldItems.length === 0 ? <p className="market-field-hint">没有识别到世界设定；可重新导入 TXT。</p> : null}
                            {bundle.worldItems.map((item) => (
                                <article key={item.id} className="market-script-card">
                                    <div className="market-script-card-main">
                                        <div className="market-script-card-fields">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Checkbox
                                                    checked={scope.worldItems.includes(item.id)}
                                                    onChange={(event) => {
                                                        const checked = event.target.checked;
                                                        updateScope((target) => {
                                                            target.worldItems = toggleInList(target.worldItems, item.id, checked);
                                                            if (!checked) target.worldImages = target.worldImages.filter((id) => id !== item.id);
                                                        });
                                                    }}
                                                >
                                                    公开
                                                </Checkbox>
                                                <Select
                                                    size="small"
                                                    value={item.kind}
                                                    options={WORLD_KIND_OPTIONS}
                                                    onChange={(kind) =>
                                                        updateBundle((target) => {
                                                            const entry = target.worldItems.find((row) => row.id === item.id);
                                                            if (entry) entry.kind = kind as ScriptWorldItem["kind"];
                                                        })
                                                    }
                                                />
                                            </div>
                                            <Input
                                                value={item.name}
                                                aria-label="设定名称"
                                                onChange={(event) =>
                                                    updateBundle((target) => {
                                                        const entry = target.worldItems.find((row) => row.id === item.id);
                                                        if (entry) entry.name = event.target.value;
                                                    })
                                                }
                                            />
                                            <Input.TextArea
                                                rows={4}
                                                value={item.description}
                                                onChange={(event) =>
                                                    updateBundle((target) => {
                                                        const entry = target.worldItems.find((row) => row.id === item.id);
                                                        if (entry) entry.description = event.target.value;
                                                    })
                                                }
                                            />
                                        </div>
                                        {renderImageField(
                                            item,
                                            scope.worldItems.includes(item.id),
                                            scope.worldImages.includes(item.id),
                                            (resourceId) =>
                                                updateBundle((target) => {
                                                    const entry = target.worldItems.find((row) => row.id === item.id);
                                                    if (entry) entry.imageResourceId = resourceId;
                                                }),
                                            (checked) =>
                                                updateScope((target) => {
                                                    target.worldImages = toggleInList(target.worldImages, item.id, checked);
                                                }),
                                        )}
                                    </div>
                                </article>
                            ))}
                        </div>
                    ) : null}
                </div>
                <aside className="market-script-editor-side">
                    <section>
                        <h3>公开试读</h3>
                        <p className="market-field-hint">买家购买前只能看到这里勾选的内容；未勾选章节、资料、图片和完整原文不会出现在公开接口。</p>
                        <dl>
                            <div>
                                <dt>正文章节</dt>
                                <dd>
                                    {publicSummary?.selectedChapters ?? 0} / {publicSummary?.totalChapters ?? 0} 集
                                </dd>
                            </div>
                            <div>
                                <dt>指定片段</dt>
                                <dd>{publicSummary?.selectedFragments ?? 0} 集</dd>
                            </div>
                            <div>
                                <dt>大纲</dt>
                                <dd>
                                    {publicSummary?.selectedOutlineEpisodes ?? 0} 集 / {publicSummary?.selectedOutlineNodes ?? 0} 节点
                                </dd>
                            </div>
                            <div>
                                <dt>角色</dt>
                                <dd>
                                    {publicSummary?.selectedCharacters ?? 0} 个 / 配图 {publicSummary?.selectedCharacterImages ?? 0} 张
                                </dd>
                            </div>
                            <div>
                                <dt>世界设定</dt>
                                <dd>
                                    {publicSummary?.selectedWorldItems ?? 0} 条 / 配图 {publicSummary?.selectedWorldImages ?? 0} 张
                                </dd>
                            </div>
                        </dl>
                        {publicSummary && publicSummary.selectedChapters === 0 ? <p className="market-script-zero">尚未选择公开试读章节。可以保存草稿或提交审核，但买家购买前看不到正文。</p> : null}
                        <Button block icon={<Search className="size-4" />} onClick={() => openScope("chapters")}>
                            管理公开范围
                        </Button>
                    </section>
                    <section>
                        <h3>整章试读还是片段</h3>
                        <p className="market-field-hint">每个章节可单独选择「不公开 / 整章试读 / 指定片段」；片段只公开首尾段落之间的内容。</p>
                    </section>
                </aside>
            </div>
            <ScopeManagerModal open={scopeOpen} tab={scopeTab} onTabChange={setScopeTab} bundle={bundle} scope={scope} onClose={() => setScopeOpen(false)} onChange={(nextScope) => applyDraft({ bundle, scope: nextScope }, issues)} />
        </section>
    );
}

function blockIndex(chapter: ScriptChapter, blockId?: string) {
    if (!blockId) return -1;
    return chapter.blocks.findIndex((block) => block.id === blockId);
}

const EMPTY_SCOPE: ScriptScope = {
    chapters: {},
    outlineEpisodes: [],
    outlineNodes: [],
    storyOutlinePublic: false,
    planningPublic: false,
    characters: [],
    characterImages: [],
    worldItems: [],
    worldImages: [],
};

function ShotPreview({ shots }: { shots: ScriptShot[] }) {
    return (
        <details className="market-script-shots">
            <summary>分镜 · {shots.length} 个</summary>
            <div>
                {shots.slice(0, 20).map((shot) => (
                    <article key={shot.id}>
                        <strong>分镜 {shot.index || "—"}</strong>
                        {shot.scene ? <span>空间：{shot.scene}</span> : null}
                        {shot.characters.length ? <span>角色：{shot.characters.join("、")}</span> : null}
                        {shot.prompt ? <p>画面：{shot.prompt}</p> : null}
                    </article>
                ))}
                {shots.length > 20 ? <p className="market-field-hint">仅预览前 20 个分镜。</p> : null}
            </div>
        </details>
    );
}

function ScriptImageField({
    itemName,
    resourceId,
    canPublic,
    publicSelected,
    onChangeResource,
    onTogglePublic,
}: {
    itemName: string;
    resourceId?: string;
    canPublic: boolean;
    publicSelected: boolean;
    onChangeResource: (resourceId: string) => void;
    onTogglePublic: (checked: boolean) => void;
}) {
    const { message } = App.useApp();
    const inputRef = useRef<HTMLInputElement>(null);
    const lastFile = useRef<File | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [pickerOpen, setPickerOpen] = useState(false);

    const upload = async (file: File) => {
        lastFile.current = file;
        setBusy(true);
        setError("");
        try {
            const resource = await uploadResourceFile(file, "image", { fileName: file.name });
            onChangeResource(resource.id);
            message.success(`「${itemName}」配图已更新`);
        } catch (uploadError) {
            setError(uploadError instanceof Error ? uploadError.message : "配图上传失败");
        } finally {
            setBusy(false);
            if (inputRef.current) inputRef.current.value = "";
        }
    };

    return (
        <div className="market-script-image">
            {resourceId ? (
                <img src={resourceFileUrl(resourceId)} alt={`${itemName} 配图`} />
            ) : (
                <div className="market-script-image-empty">
                    <ImagePlus className="size-5" aria-hidden />
                    <span>可选配图</span>
                </div>
            )}
            <div className="market-script-image-actions">
                <Button size="small" icon={<Upload className="size-3.5" />} loading={busy} onClick={() => inputRef.current?.click()}>
                    {resourceId ? "替换" : "上传图片"}
                </Button>
                <Button size="small" onClick={() => setPickerOpen(true)} disabled={busy}>
                    从资产选
                </Button>
                {resourceId ? (
                    <Button
                        size="small"
                        type="text"
                        danger
                        icon={<Trash2 className="size-3.5" />}
                        onClick={() => {
                            onChangeResource("");
                            onTogglePublic(false);
                        }}
                    >
                        移除
                    </Button>
                ) : null}
            </div>
            {resourceId ? (
                <Checkbox checked={publicSelected} disabled={!canPublic} onChange={(event) => onTogglePublic(event.target.checked)}>
                    公开配图
                </Checkbox>
            ) : null}
            {!canPublic ? <span className="market-field-hint">先公开条目才能公开配图</span> : null}
            {error ? (
                <div className="market-script-image-error">
                    <AlertTriangle className="size-3.5" aria-hidden />
                    <span>{error}</span>
                    <Button size="small" onClick={() => lastFile.current && void upload(lastFile.current)}>
                        重试
                    </Button>
                </div>
            ) : null}
            <input
                ref={inputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void upload(file);
                }}
            />
            <AssetImagePicker
                open={pickerOpen}
                onClose={() => setPickerOpen(false)}
                onPick={async (picked) => {
                    setPickerOpen(false);
                    setBusy(true);
                    setError("");
                    try {
                        const id = await assetToResourceId(picked);
                        onChangeResource(id);
                        message.success(`「${itemName}」已使用资产图片`);
                    } catch (pickError) {
                        setError(pickError instanceof Error ? pickError.message : "资产图片不可用");
                    } finally {
                        setBusy(false);
                    }
                }}
            />
        </div>
    );
}

async function assetToResourceId(asset: ImageAsset) {
    const existing = resourceIdFromStorageKey(asset.data.storageKey);
    if (existing) return existing;
    const response = await fetch(asset.data.dataUrl);
    if (!response.ok) throw new Error("无法读取资产图片");
    const blob = await response.blob();
    const file = new File([blob], `${asset.title || "asset"}.png`, { type: asset.data.mimeType || blob.type || "image/png" });
    const resource = await uploadResourceFile(file, "image", { fileName: file.name });
    return resource.id;
}

function AssetImagePicker({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (asset: ImageAsset) => void | Promise<void> }) {
    const assets = useAssetStore((state) => state.assets);
    const images = useMemo(() => assets.filter((asset): asset is ImageAsset => asset.kind === "image" && Boolean(asset.data.dataUrl)), [assets]);
    return (
        <AppModal open={open} onCancel={onClose} footer={null} width={760} title="从资产库选择配图">
            {images.length === 0 ? <p className="market-field-hint">资产库还没有图片。可先上传，或继续使用本地上传。</p> : null}
            <div className="market-script-asset-grid">
                {images.slice(0, 60).map((asset) => (
                    <button key={asset.id} type="button" className="market-script-asset" onClick={() => void onPick(asset)}>
                        <img src={asset.data.dataUrl} alt={asset.title} loading="lazy" />
                        <span>{asset.title}</span>
                    </button>
                ))}
            </div>
        </AppModal>
    );
}

function ScopeManagerModal({
    open,
    tab,
    onTabChange,
    bundle,
    scope,
    onClose,
    onChange,
}: {
    open: boolean;
    tab: ScopeTab;
    onTabChange: (tab: ScopeTab) => void;
    bundle: ScriptBundle;
    scope: ScriptScope;
    onClose: () => void;
    onChange: (scope: ScriptScope) => void;
}) {
    const { message, modal } = App.useApp();
    const [search, setSearch] = useState("");
    const [onlySelected, setOnlySelected] = useState(false);
    const [page, setPage] = useState(1);
    const [bulkCount, setBulkCount] = useState<number | null>(null);
    const [outlineSearch, setOutlineSearch] = useState("");
    const [characterSearch, setCharacterSearch] = useState("");
    const [worldKind, setWorldKind] = useState<"all" | ScriptWorldItem["kind"]>("all");
    const [worldSearch, setWorldSearch] = useState("");

    const selectedCount = bundle.chapters.filter((chapter) => scope.chapters[chapter.id]).length;
    const filtered = bundle.chapters.filter((chapter) => {
        if (onlySelected && !scope.chapters[chapter.id]) return false;
        const keyword = search.trim().toLowerCase();
        if (!keyword) return true;
        return chapterTitle(chapter).toLowerCase().includes(keyword) || String(chapter.number).includes(keyword) || chapter.title.toLowerCase().includes(keyword);
    });
    const pageCount = Math.max(1, Math.ceil(filtered.length / CHAPTER_PAGE_SIZE));
    const currentPage = Math.min(page, pageCount);
    const pageItems = filtered.slice((currentPage - 1) * CHAPTER_PAGE_SIZE, currentPage * CHAPTER_PAGE_SIZE);
    const allPageSelected = pageItems.length > 0 && pageItems.every((chapter) => Boolean(scope.chapters[chapter.id]));

    const change = (mutator: (target: ScriptScope) => void) => {
        const next = clone(scope);
        mutator(next);
        onChange(next);
    };

    const setSelection = (chapter: ScriptChapter, selection: ScriptChapterSelection | null) => {
        change((target) => {
            if (!selection) delete target.chapters[chapter.id];
            else target.chapters[chapter.id] = selection;
        });
    };

    const applyFirstN = () => {
        const value = Math.floor(Number(bulkCount));
        if (!bulkCount || !Number.isInteger(value) || value < 1 || value > bundle.chapters.length) {
            message.error(`请输入 1–${bundle.chapters.length} 之间的整数`);
            return;
        }
        change((target) => {
            bundle.chapters.slice(0, value).forEach((chapter) => {
                target.chapters[chapter.id] = { mode: "full" };
            });
        });
        message.success(`已选前 ${value} 集为整章试读`);
    };

    const addToList = (list: string[], ids: string[]) => Array.from(new Set([...list, ...ids]));
    const removeFromList = (list: string[], ids: string[]) => list.filter((id) => !ids.includes(id));
    const outlineKeyword = outlineSearch.trim().toLowerCase();
    const filteredEpisodes = bundle.outlineEpisodes.filter((episode) => !outlineKeyword || `第${episode.number}集 ${episode.title}`.toLowerCase().includes(outlineKeyword));
    const filteredNodes = bundle.outlineNodes.filter((node) => !outlineKeyword || node.title.toLowerCase().includes(outlineKeyword));
    const selectedEpisodes = bundle.outlineEpisodes.filter((episode) => scope.outlineEpisodes.includes(episode.id)).length;
    const selectedNodes = bundle.outlineNodes.filter((node) => scope.outlineNodes.includes(node.id)).length;
    const characterKeyword = characterSearch.trim().toLowerCase();
    const filteredCharacters = bundle.characters.filter((character) => !characterKeyword || character.name.toLowerCase().includes(characterKeyword) || character.role.toLowerCase().includes(characterKeyword));
    const selectedCharacters = bundle.characters.filter((character) => scope.characters.includes(character.id)).length;
    const selectedCharacterImages = bundle.characters.filter((character) => scope.characterImages.includes(character.id)).length;
    const worldKeyword = worldSearch.trim().toLowerCase();
    const filteredWorld = bundle.worldItems.filter((item) => (worldKind === "all" || item.kind === worldKind) && (!worldKeyword || item.name.toLowerCase().includes(worldKeyword)));
    const selectedWorldItems = bundle.worldItems.filter((item) => scope.worldItems.includes(item.id)).length;
    const selectedWorldImages = bundle.worldItems.filter((item) => scope.worldImages.includes(item.id)).length;

    return (
        <AppModal
            open={open}
            onCancel={onClose}
            width={900}
            title="管理公开范围"
            footer={
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="market-field-hint">
                        公开：正文 {selectedCount}/{bundle.chapters.length} 章 · 大纲 {selectedEpisodes}/{bundle.outlineEpisodes.length} 集 + {selectedNodes}/{bundle.outlineNodes.length} 节点 · 角色 {selectedCharacters}/{bundle.characters.length} · 世界{" "}
                        {selectedWorldItems}/{bundle.worldItems.length}
                    </span>
                    <Button type="primary" onClick={onClose}>
                        完成
                    </Button>
                </div>
            }
        >
            <Segmented
                block
                className="market-scope-tabs"
                value={tab}
                onChange={(value) => onTabChange(value as ScopeTab)}
                options={[
                    { value: "chapters", label: `正文 ${selectedCount}/${bundle.chapters.length}` },
                    { value: "outline", label: `大纲 ${selectedEpisodes + selectedNodes}` },
                    { value: "characters", label: `角色 ${selectedCharacters}` },
                    { value: "world", label: `世界设定 ${selectedWorldItems}` },
                ]}
            />
            {tab === "chapters" ? (
                <>
                    <div className="market-script-scope-toolbar">
                        <div className="market-script-scope-count">
                            <strong>{selectedCount}</strong>
                            <span>/ {bundle.chapters.length} 章</span>
                        </div>
                        <Input
                            prefix={<Search className="size-3.5" />}
                            allowClear
                            placeholder="按章节号或标题搜索"
                            value={search}
                            onChange={(event) => {
                                setSearch(event.target.value);
                                setPage(1);
                            }}
                        />
                        <div className="flex items-center gap-2">
                            <InputNumber min={1} max={bundle.chapters.length} placeholder="N" value={bulkCount} onChange={(value) => setBulkCount(value)} />
                            <Button onClick={applyFirstN}>选前 N 章</Button>
                        </div>
                        <Button
                            type="link"
                            onClick={() => {
                                modal.confirm({
                                    title: `将公开全部 ${bundle.chapters.length} 章`,
                                    content: "全部正文章节都会在购买前对买家可见，确认继续？",
                                    okText: "公开全部",
                                    cancelText: "取消",
                                    onOk: () => {
                                        change((target) => {
                                            bundle.chapters.forEach((chapter) => {
                                                target.chapters[chapter.id] = { mode: "full" };
                                            });
                                        });
                                    },
                                });
                            }}
                        >
                            全选提示：公开全部 {bundle.chapters.length} 章
                        </Button>
                        <Button
                            type="link"
                            danger
                            onClick={() =>
                                change((target) => {
                                    target.chapters = {};
                                })
                            }
                        >
                            清空
                        </Button>
                    </div>
                    <div className="market-script-scope-filter">
                        <Checkbox
                            checked={onlySelected}
                            onChange={(event) => {
                                setOnlySelected(event.target.checked);
                                setPage(1);
                            }}
                        >
                            只看已选
                        </Checkbox>
                        <Checkbox
                            checked={allPageSelected}
                            indeterminate={!allPageSelected && pageItems.some((chapter) => Boolean(scope.chapters[chapter.id]))}
                            onChange={(event) => {
                                const checked = event.target.checked;
                                change((target) => {
                                    pageItems.forEach((chapter) => {
                                        if (checked) target.chapters[chapter.id] = { mode: "full" };
                                        else delete target.chapters[chapter.id];
                                    });
                                });
                            }}
                        >
                            全选本页（仅当前 {pageItems.length} 章）
                        </Checkbox>
                        <span className="market-field-hint">跨页保留已选章节；未选章节不会出现在公开接口。</span>
                    </div>
                    <div className="market-script-scope-list">
                        {pageItems.length === 0 ? <p className="market-field-hint">没有匹配的章节。</p> : null}
                        {pageItems.map((chapter) => {
                            const selection = scope.chapters[chapter.id];
                            return (
                                <article key={chapter.id} className="market-script-scope-row">
                                    <Checkbox checked={Boolean(selection)} onChange={(event) => setSelection(chapter, event.target.checked ? { mode: "full" } : null)} />
                                    <div className="market-script-scope-row-main">
                                        <strong>{chapterTitle(chapter)}</strong>
                                        <span className="market-field-hint">
                                            {chapter.wordCount} 字 · {chapter.blocks.length} 段
                                        </span>
                                        {selection?.mode === "fragment" ? (
                                            <div className="market-script-fragment-picker">
                                                <Select
                                                    size="small"
                                                    value={selection.startBlockId}
                                                    options={chapter.blocks.map((block, index) => ({ value: block.id, label: blockLabel(block, index) }))}
                                                    onChange={(value) => {
                                                        const start = blockIndex(chapter, value);
                                                        const end = blockIndex(chapter, selection.endBlockId);
                                                        if (end >= 0 && start > end) message.error("片段起点必须早于终点");
                                                        else setSelection(chapter, { ...selection, startBlockId: value });
                                                    }}
                                                />
                                                <span>至</span>
                                                <Select
                                                    size="small"
                                                    value={selection.endBlockId}
                                                    options={chapter.blocks.map((block, index) => ({ value: block.id, label: blockLabel(block, index) }))}
                                                    onChange={(value) => {
                                                        const start = blockIndex(chapter, selection.startBlockId);
                                                        const end = blockIndex(chapter, value);
                                                        if (start < 0 || end < start) message.error("片段终点必须晚于起点");
                                                        else setSelection(chapter, { ...selection, endBlockId: value });
                                                    }}
                                                />
                                            </div>
                                        ) : null}
                                    </div>
                                    <Select
                                        size="small"
                                        value={selection?.mode || "hidden"}
                                        options={[
                                            { value: "hidden", label: "不公开" },
                                            { value: "full", label: "整章试读" },
                                            { value: "fragment", label: "片段" },
                                        ]}
                                        onChange={(mode) => {
                                            if (mode === "fragment") {
                                                setSelection(chapter, { mode: "fragment", startBlockId: chapter.blocks[0]?.id, endBlockId: chapter.blocks[chapter.blocks.length - 1]?.id });
                                            } else if (mode === "full") {
                                                setSelection(chapter, { mode: "full" });
                                            } else {
                                                setSelection(chapter, null);
                                            }
                                        }}
                                    />
                                </article>
                            );
                        })}
                    </div>
                    <Pagination current={currentPage} pageSize={CHAPTER_PAGE_SIZE} total={filtered.length} showSizeChanger={false} onChange={(value) => setPage(value)} />
                </>
            ) : null}
            {tab === "outline" ? (
                <>
                    <div className="market-script-scope-toolbar">
                        <Input prefix={<Search className="size-3.5" />} allowClear placeholder="按集号或标题筛选大纲" value={outlineSearch} onChange={(event) => setOutlineSearch(event.target.value)} />
                        <span className="market-field-hint">
                            集 {selectedEpisodes}/{bundle.outlineEpisodes.length} · 节点 {selectedNodes}/{bundle.outlineNodes.length}
                        </span>
                    </div>
                    <div className="market-script-public-flags">
                        <Checkbox
                            checked={scope.planningPublic}
                            onChange={(event) =>
                                change((target) => {
                                    target.planningPublic = event.target.checked;
                                })
                            }
                        >
                            公开剧本名称与一句话卖点
                        </Checkbox>
                        <Checkbox
                            checked={scope.storyOutlinePublic}
                            onChange={(event) =>
                                change((target) => {
                                    target.storyOutlinePublic = event.target.checked;
                                })
                            }
                        >
                            公开故事大纲正文
                        </Checkbox>
                    </div>
                    <div className="market-script-scope-filter">
                        <Button
                            size="small"
                            onClick={() =>
                                change((target) => {
                                    target.outlineEpisodes = bundle.outlineEpisodes.map((episode) => episode.id);
                                })
                            }
                        >
                            公开全部集
                        </Button>
                        <Button
                            size="small"
                            onClick={() =>
                                change((target) => {
                                    target.outlineEpisodes = [];
                                })
                            }
                        >
                            清空集
                        </Button>
                        <Button
                            size="small"
                            onClick={() =>
                                change((target) => {
                                    target.outlineNodes = bundle.outlineNodes.map((node) => node.id);
                                })
                            }
                        >
                            公开全部节点
                        </Button>
                        <Button
                            size="small"
                            onClick={() =>
                                change((target) => {
                                    target.outlineNodes = [];
                                })
                            }
                        >
                            清空节点
                        </Button>
                    </div>
                    <div className="market-script-scope-list">
                        <div className="market-scope-group-title">分集大纲</div>
                        {filteredEpisodes.length === 0 ? <p className="market-field-hint">没有匹配的分集大纲。</p> : null}
                        {filteredEpisodes.map((episode) => (
                            <article key={episode.id} className="market-script-scope-row">
                                <Checkbox
                                    checked={scope.outlineEpisodes.includes(episode.id)}
                                    onChange={(event) =>
                                        change((target) => {
                                            target.outlineEpisodes = event.target.checked ? addToList(target.outlineEpisodes, [episode.id]) : removeFromList(target.outlineEpisodes, [episode.id]);
                                        })
                                    }
                                />
                                <div className="market-script-scope-row-main">
                                    <strong>{episode.number > 0 ? `第${episode.number}集：${episode.title}` : episode.title}</strong>
                                    <span className="market-field-hint">{episode.text.replace(/\s+/g, " ").slice(0, 90) || "—"}</span>
                                </div>
                            </article>
                        ))}
                        <div className="market-scope-group-title">剧情节点</div>
                        {filteredNodes.length === 0 ? <p className="market-field-hint">没有匹配的剧情节点。</p> : null}
                        {filteredNodes.map((node) => (
                            <article key={node.id} className="market-script-scope-row">
                                <Checkbox
                                    checked={scope.outlineNodes.includes(node.id)}
                                    onChange={(event) =>
                                        change((target) => {
                                            target.outlineNodes = event.target.checked ? addToList(target.outlineNodes, [node.id]) : removeFromList(target.outlineNodes, [node.id]);
                                        })
                                    }
                                />
                                <div className="market-script-scope-row-main">
                                    <strong>{node.title}</strong>
                                    <span className="market-field-hint">{node.text.replace(/\s+/g, " ").slice(0, 90) || "—"}</span>
                                </div>
                            </article>
                        ))}
                    </div>
                </>
            ) : null}
            {tab === "characters" ? (
                <>
                    <div className="market-script-scope-toolbar">
                        <Input prefix={<Search className="size-3.5" />} allowClear placeholder="按角色名或定位筛选" value={characterSearch} onChange={(event) => setCharacterSearch(event.target.value)} />
                        <span className="market-field-hint">
                            角色 {selectedCharacters}/{bundle.characters.length} · 配图 {selectedCharacterImages}
                        </span>
                    </div>
                    <div className="market-script-scope-filter">
                        <Button
                            size="small"
                            onClick={() =>
                                change((target) => {
                                    target.characters = bundle.characters.map((character) => character.id);
                                    target.characterImages = target.characterImages.filter((id) => target.characters.includes(id));
                                })
                            }
                        >
                            全选角色
                        </Button>
                        <Button
                            size="small"
                            onClick={() =>
                                change((target) => {
                                    target.characters = [];
                                    target.characterImages = [];
                                })
                            }
                        >
                            清空角色
                        </Button>
                        <Button
                            size="small"
                            onClick={() =>
                                change((target) => {
                                    target.characterImages = bundle.characters.filter((character) => character.imageResourceId && target.characters.includes(character.id)).map((character) => character.id);
                                })
                            }
                        >
                            公开全部已有配图
                        </Button>
                        <Button
                            size="small"
                            onClick={() =>
                                change((target) => {
                                    target.characterImages = [];
                                })
                            }
                        >
                            清空配图
                        </Button>
                    </div>
                    <div className="market-script-scope-list">
                        {filteredCharacters.length === 0 ? <p className="market-field-hint">没有匹配的角色。</p> : null}
                        {filteredCharacters.map((character) => {
                            const selected = scope.characters.includes(character.id);
                            const imageSelected = scope.characterImages.includes(character.id);
                            return (
                                <article key={character.id} className="market-script-scope-entity">
                                    <Checkbox
                                        checked={selected}
                                        onChange={(event) =>
                                            change((target) => {
                                                const checked = event.target.checked;
                                                target.characters = checked ? addToList(target.characters, [character.id]) : removeFromList(target.characters, [character.id]);
                                                if (!checked) target.characterImages = removeFromList(target.characterImages, [character.id]);
                                            })
                                        }
                                    />
                                    <div className="market-script-scope-thumb">{character.imageResourceId ? <img src={resourceFileUrl(character.imageResourceId)} alt={character.name} loading="lazy" /> : <span>无图</span>}</div>
                                    <div className="market-script-scope-entity-main">
                                        <strong>{character.name}</strong>
                                        <span className="market-field-hint">{character.role || "未标注定位"}</span>
                                    </div>
                                    <Checkbox
                                        checked={imageSelected}
                                        disabled={!selected || !character.imageResourceId}
                                        onChange={(event) =>
                                            change((target) => {
                                                target.characterImages = event.target.checked ? addToList(target.characterImages, [character.id]) : removeFromList(target.characterImages, [character.id]);
                                            })
                                        }
                                    >
                                        公开配图
                                    </Checkbox>
                                </article>
                            );
                        })}
                    </div>
                </>
            ) : null}
            {tab === "world" ? (
                <>
                    <div className="market-script-scope-toolbar">
                        <Select value={worldKind} onChange={(value) => setWorldKind(value)} options={[{ value: "all", label: "全部类型" }, ...WORLD_KIND_OPTIONS]} />
                        <Input prefix={<Search className="size-3.5" />} allowClear placeholder="按设定名称筛选" value={worldSearch} onChange={(event) => setWorldSearch(event.target.value)} />
                        <span className="market-field-hint">
                            条目 {selectedWorldItems}/{bundle.worldItems.length} · 配图 {selectedWorldImages}
                        </span>
                    </div>
                    <div className="market-script-scope-filter">
                        <Button
                            size="small"
                            onClick={() =>
                                change((target) => {
                                    target.worldItems = addToList(
                                        target.worldItems,
                                        filteredWorld.map((item) => item.id),
                                    );
                                })
                            }
                        >
                            公开当前筛选
                        </Button>
                        <Button
                            size="small"
                            onClick={() =>
                                change((target) => {
                                    const ids = filteredWorld.map((item) => item.id);
                                    target.worldItems = removeFromList(target.worldItems, ids);
                                    target.worldImages = removeFromList(target.worldImages, ids);
                                })
                            }
                        >
                            清空当前筛选
                        </Button>
                        <Button
                            size="small"
                            onClick={() =>
                                change((target) => {
                                    target.worldImages = addToList(
                                        target.worldImages,
                                        filteredWorld.filter((item) => item.imageResourceId && target.worldItems.includes(item.id)).map((item) => item.id),
                                    );
                                })
                            }
                        >
                            公开筛选中已有配图
                        </Button>
                        <Button
                            size="small"
                            onClick={() =>
                                change((target) => {
                                    target.worldImages = removeFromList(
                                        target.worldImages,
                                        filteredWorld.map((item) => item.id),
                                    );
                                })
                            }
                        >
                            清空筛选配图
                        </Button>
                    </div>
                    <div className="market-script-scope-list">
                        {filteredWorld.length === 0 ? <p className="market-field-hint">没有匹配的世界设定。</p> : null}
                        {filteredWorld.map((item) => {
                            const selected = scope.worldItems.includes(item.id);
                            const imageSelected = scope.worldImages.includes(item.id);
                            return (
                                <article key={item.id} className="market-script-scope-entity">
                                    <Checkbox
                                        checked={selected}
                                        onChange={(event) =>
                                            change((target) => {
                                                const checked = event.target.checked;
                                                target.worldItems = checked ? addToList(target.worldItems, [item.id]) : removeFromList(target.worldItems, [item.id]);
                                                if (!checked) target.worldImages = removeFromList(target.worldImages, [item.id]);
                                            })
                                        }
                                    />
                                    <div className="market-script-scope-thumb">{item.imageResourceId ? <img src={resourceFileUrl(item.imageResourceId)} alt={item.name} loading="lazy" /> : <span>无图</span>}</div>
                                    <div className="market-script-scope-entity-main">
                                        <span className="market-pill">{WORLD_KIND_OPTIONS.find((option) => option.value === item.kind)?.label || "设定"}</span>
                                        <strong>{item.name}</strong>
                                    </div>
                                    <Checkbox
                                        checked={imageSelected}
                                        disabled={!selected || !item.imageResourceId}
                                        onChange={(event) =>
                                            change((target) => {
                                                target.worldImages = event.target.checked ? addToList(target.worldImages, [item.id]) : removeFromList(target.worldImages, [item.id]);
                                            })
                                        }
                                    >
                                        公开配图
                                    </Checkbox>
                                </article>
                            );
                        })}
                    </div>
                </>
            ) : null}
        </AppModal>
    );
}
