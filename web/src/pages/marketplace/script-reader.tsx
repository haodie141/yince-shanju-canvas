import { Select } from "antd";
import { BookOpenText, FileText, Globe2, ScrollText, Users } from "lucide-react";
import { useMemo, useState } from "react";

import { formatCredits } from "@/constant/credits";
import type { MarketDramaMeta, MarketLicenseTerms, MarketListingKind, ScriptBundle, ScriptChapter, ScriptWorldKind } from "@/services/api/marketplace";
import { ScriptBody, ScriptMarkdown } from "./script-rich-text";
import "./marketplace.css";

export type MarketScriptReaderData = {
    id?: string;
    kind?: MarketListingKind;
    title: string;
    summary?: string;
    coverUrl?: string;
    sellerName?: string;
    version?: number;
    priceMicrocredits?: number;
    licenseTerms?: MarketLicenseTerms;
    dramaMeta?: MarketDramaMeta;
    sampleText?: string;
    scriptContent?: string;
    outlineContent?: string;
    charactersContent?: string;
    worldContent?: string;
    /** 结构化剧本：公开投影或购买版本完整内容，由后端按权限构造。 */
    scriptBundle?: ScriptBundle;
};

type ReaderSection = "content" | "outline" | "characters" | "world" | "info";

const SECTIONS: Array<{ key: ReaderSection; label: string; icon: typeof ScrollText }> = [
    { key: "content", label: "正文", icon: ScrollText },
    { key: "outline", label: "大纲", icon: FileText },
    { key: "characters", label: "角色", icon: Users },
    { key: "world", label: "世界设定", icon: Globe2 },
    { key: "info", label: "作品信息", icon: BookOpenText },
];

const CHAPTER_HEADING = /^第[0-9一二三四五六七八九十百零]+[集章]/;

/** 与后端 splitMarketScriptChapters 保持同一章节口径，阅读页只做展示拆分。 */
export function splitScriptChapters(content?: string) {
    const normalized = (content || "").replace(/\r\n/g, "\n").trim();
    if (!normalized) return [];
    const chapters: Array<{ title: string; text: string }> = [];
    let current: { title: string; text: string } | null = null;
    for (const line of normalized.split("\n")) {
        if (CHAPTER_HEADING.test(line.trim())) {
            if (current) chapters.push(current);
            current = { title: line.trim(), text: `${line}\n` };
            continue;
        }
        if (current) current.text += `${line}\n`;
        else current = { title: "正文", text: `${line}\n` };
    }
    if (current) chapters.push(current);
    return chapters.map((chapter) => ({ ...chapter, text: chapter.text.trim() })).filter((chapter) => chapter.text);
}

function factValue(value?: string | number) {
    if (typeof value === "number") return value > 0 ? String(value) : "—";
    return value?.trim() || "—";
}

function ReaderCover({ url, title }: { url?: string; title: string }) {
    const [failed, setFailed] = useState(false);
    if (!url || failed) {
        return (
            <div className="market-reader-cover-fallback">
                <BookOpenText className="size-8" aria-hidden />
                <span>{title}</span>
                <small>暂无封面</small>
            </div>
        );
    }
    return <img src={url} alt={`${title} 封面`} loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

const WORLD_KIND_LABELS: Record<ScriptWorldKind, string> = {
    worldview: "世界观",
    scene: "场景",
    prop: "道具",
    relation: "人物关系",
};

function chapterLabel(chapter: ScriptChapter) {
    const title = chapter.title?.trim() || "未命名";
    if (chapter.number > 0 && !title.includes(`第${chapter.number}集`)) return `第${chapter.number}集：${title}`;
    return title;
}

export function MarketScriptReader({ data, mode = "read" }: { data: MarketScriptReaderData; mode?: "read" | "review" }) {
    const [section, setSection] = useState<ReaderSection>("content");
    const [chapterIndex, setChapterIndex] = useState(0);
    const bundle = data.scriptBundle;
    const legacyChapters = useMemo(() => splitScriptChapters(data.scriptContent), [data.scriptContent]);
    const chapters = useMemo(() => (bundle ? bundle.chapters.map((chapter) => ({ title: chapterLabel(chapter), text: chapter.text })) : legacyChapters), [bundle, legacyChapters]);
    const terms = data.licenseTerms;
    const drama = data.dramaMeta;
    const currentChapter = chapters[Math.min(chapterIndex, Math.max(chapters.length - 1, 0))];
    return (
        <div className="market-reader">
            {mode === "review" ? <div className="market-reader-review-bar">审阅视图：试读样章公开；完整正文仅购买者可见；大纲、角色与世界设定随作品公开。请核对章节、封面与公开范围。</div> : null}
            <section className="market-reader-hero">
                <div className="market-reader-cover">
                    <ReaderCover url={data.coverUrl} title={data.title} />
                </div>
                <div className="market-reader-meta">
                    <div className="market-reader-kicker">
                        <span className="market-pill">{data.kind === "drama" ? "成品剧" : "剧本授权"}</span>
                        {data.version ? <span className="market-pill">V{data.version}</span> : null}
                    </div>
                    <h1 className="market-reader-title">{data.title}</h1>
                    <p className="market-reader-seller">
                        发布者<span className="market-reader-seller-name">{data.sellerName || "—"}</span>
                    </p>
                    {data.summary ? <p className="market-reader-summary">{data.summary}</p> : null}
                    <dl className="market-reader-facts">
                        <div>
                            <dt>集数</dt>
                            <dd>{drama?.episodes ? `${drama.episodes} 集` : "—"}</dd>
                        </div>
                        <div>
                            <dt>授权类型</dt>
                            <dd>{data.kind === "drama" ? "发行询价" : terms?.kind === "non_exclusive" ? "非独家" : terms?.kind || "非独家"}</dd>
                        </div>
                        <div>
                            <dt>授权范围</dt>
                            <dd>{terms?.territory || "—"}</dd>
                        </div>
                        <div>
                            <dt>{data.kind === "drama" ? "授权价格" : "授权积分"}</dt>
                            <dd>{data.priceMicrocredits ? `${formatCredits(data.priceMicrocredits)} 积分` : "询价"}</dd>
                        </div>
                    </dl>
                </div>
            </section>
            <div className="market-reader-nav" role="tablist" aria-label="剧本阅读目录">
                {SECTIONS.map((item) => {
                    const Icon = item.icon;
                    return (
                        <button key={item.key} type="button" role="tab" aria-selected={section === item.key} className="market-reader-tab" onClick={() => setSection(item.key)}>
                            <Icon className="size-4" aria-hidden />
                            {item.label}
                        </button>
                    );
                })}
            </div>
            {section === "content" ? (
                <section className="market-reader-panel">
                    {chapters.length ? (
                        <>
                            <div className="market-reader-panel-head">
                                <h2>{data.scriptContent?.trim() ? "正文" : "公开试读"}</h2>
                                {chapters.length > 1 ? (
                                    <Select
                                        aria-label="选择章节"
                                        className="market-reader-chapter-select"
                                        value={Math.min(chapterIndex, chapters.length - 1)}
                                        options={chapters.map((chapter, index) => ({ value: index, label: chapter.title }))}
                                        onChange={(value) => setChapterIndex(Number(value))}
                                    />
                                ) : null}
                            </div>
                            {!data.scriptContent?.trim() && bundle ? <p className="market-reader-empty">以下为发布者公开的试读内容，购买授权后可阅读完整剧本。</p> : null}
                            <h3 className="market-reader-chapter-title">{currentChapter?.title}</h3>
                            <ScriptBody text={currentChapter?.text} />
                        </>
                    ) : data.sampleText?.trim() ? (
                        <>
                            <div className="market-reader-panel-head">
                                <h2>试读样章</h2>
                                <span className="market-pill">购买后解锁完整正文</span>
                            </div>
                            <ScriptBody text={data.sampleText} />
                        </>
                    ) : (
                        <p className="market-reader-empty">发布者暂未公开试读样章；购买授权后可阅读完整正文。</p>
                    )}
                </section>
            ) : section === "outline" ? (
                <section className="market-reader-panel">
                    <div className="market-reader-panel-head">
                        <h2>故事大纲</h2>
                    </div>
                    {bundle ? (
                        <>
                            {bundle.planning.outline ? <ScriptMarkdown text={bundle.planning.outline} empty="发布者暂未公开故事大纲。" /> : null}
                            {bundle.outlineEpisodes.length ? (
                                <div className="market-reader-outline-list">
                                    {bundle.outlineEpisodes.map((episode) => (
                                        <article key={episode.id}>
                                            <h3>{episode.number > 0 ? `第${episode.number}集：${episode.title}` : episode.title}</h3>
                                            {episode.text ? <ScriptMarkdown text={episode.text} /> : <p>—</p>}
                                        </article>
                                    ))}
                                </div>
                            ) : null}
                            {bundle.outlineNodes.length ? (
                                <div className="market-reader-outline-list">
                                    {bundle.outlineNodes.map((node) => (
                                        <article key={node.id}>
                                            <h3>{node.title}</h3>
                                            {node.text ? <ScriptMarkdown text={node.text} /> : <p>—</p>}
                                        </article>
                                    ))}
                                </div>
                            ) : null}
                            {!bundle.planning.outline && !bundle.outlineEpisodes.length && !bundle.outlineNodes.length ? <p className="market-reader-empty">发布者暂未公开故事大纲。</p> : null}
                        </>
                    ) : (
                        <ScriptMarkdown text={data.outlineContent} empty="发布者暂未填写故事大纲。" />
                    )}
                </section>
            ) : section === "characters" ? (
                <section className="market-reader-panel">
                    <div className="market-reader-panel-head">
                        <h2>角色</h2>
                    </div>
                    {bundle ? (
                        bundle.characters.length ? (
                            <div className="market-reader-card-grid">
                                {bundle.characters.map((character) => (
                                    <article key={character.id} className="market-reader-card">
                                        {character.imageUrl ? <img src={character.imageUrl} alt={character.name} loading="lazy" /> : null}
                                        <div>
                                            <h3>{character.name}</h3>
                                            {character.role ? <span className="market-pill">{character.role}</span> : null}
                                            {character.description ? <ScriptMarkdown text={character.description} /> : <p>—</p>}
                                        </div>
                                    </article>
                                ))}
                            </div>
                        ) : (
                            <p className="market-reader-empty">发布者暂未公开角色设定。</p>
                        )
                    ) : (
                        <ScriptMarkdown text={data.charactersContent} empty="发布者暂未填写角色介绍。" />
                    )}
                </section>
            ) : section === "world" ? (
                <section className="market-reader-panel">
                    <div className="market-reader-panel-head">
                        <h2>世界设定</h2>
                    </div>
                    {bundle ? (
                        bundle.worldItems.length ? (
                            <div className="market-reader-card-grid">
                                {bundle.worldItems.map((item) => (
                                    <article key={item.id} className="market-reader-card">
                                        {item.imageUrl ? <img src={item.imageUrl} alt={item.name} loading="lazy" /> : null}
                                        <div>
                                            <span className="market-pill">{WORLD_KIND_LABELS[item.kind] || "设定"}</span>
                                            <h3>{item.name}</h3>
                                            {item.description ? <ScriptMarkdown text={item.description} /> : <p>—</p>}
                                        </div>
                                    </article>
                                ))}
                            </div>
                        ) : (
                            <p className="market-reader-empty">发布者暂未公开世界设定。</p>
                        )
                    ) : (
                        <ScriptMarkdown text={data.worldContent} empty="发布者暂未填写世界设定。" />
                    )}
                </section>
            ) : (
                <section className="market-reader-panel">
                    <div className="market-reader-panel-head">
                        <h2>作品信息</h2>
                    </div>
                    <dl className="market-reader-info-grid">
                        <div>
                            <dt>作品名称</dt>
                            <dd>{data.title}</dd>
                        </div>
                        <div>
                            <dt>发布者</dt>
                            <dd>{data.sellerName || "—"}</dd>
                        </div>
                        <div>
                            <dt>版本</dt>
                            <dd>{data.version ? `V${data.version}` : "—"}</dd>
                        </div>
                        <div>
                            <dt>分类</dt>
                            <dd>{data.kind === "drama" ? "成品剧" : "剧本"}</dd>
                        </div>
                        <div>
                            <dt>授权类型</dt>
                            <dd>{data.kind === "drama" ? "发行询价" : terms?.kind === "non_exclusive" ? "非独家" : terms?.kind || "—"}</dd>
                        </div>
                        <div>
                            <dt>授权地区</dt>
                            <dd>{factValue(terms?.territory)}</dd>
                        </div>
                        <div>
                            <dt>授权期限</dt>
                            <dd>{factValue(terms?.term)}</dd>
                        </div>
                        <div>
                            <dt>渠道范围</dt>
                            <dd>{factValue(terms?.channels)}</dd>
                        </div>
                        <div>
                            <dt>改编范围</dt>
                            <dd>{factValue(terms?.adaptation)}</dd>
                        </div>
                        <div>
                            <dt>集数</dt>
                            <dd>{drama?.episodes ? `${drama.episodes} 集` : "—"}</dd>
                        </div>
                        <div>
                            <dt>语言</dt>
                            <dd>{factValue(drama?.language)}</dd>
                        </div>
                        <div>
                            <dt>发行状态</dt>
                            <dd>{factValue(drama?.releaseStatus)}</dd>
                        </div>
                        <div>
                            <dt>可授权地区</dt>
                            <dd>{drama?.regions?.length ? drama.regions.join("、") : "—"}</dd>
                        </div>
                        <div>
                            <dt>可授权渠道</dt>
                            <dd>{drama?.channels?.length ? drama.channels.join("、") : "—"}</dd>
                        </div>
                        <div>
                            <dt>授权积分</dt>
                            <dd>{data.priceMicrocredits ? `${formatCredits(data.priceMicrocredits)} 积分` : "发行询价"}</dd>
                        </div>
                    </dl>
                </section>
            )}
        </div>
    );
}
