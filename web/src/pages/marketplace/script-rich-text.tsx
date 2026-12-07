import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Camera, Music2 } from "lucide-react";

import { normalizeScriptMarkdown, splitScriptShots } from "@/lib/marketplace/script-render";
import "./marketplace.css";

/** 剧本中的标题、列表与加粗按 Markdown 渲染；图片与脚本链接不参与展示。 */
export function ScriptMarkdown({ text, empty }: { text?: string; empty?: string }) {
    if (!text?.trim()) return empty ? <p className="market-reader-empty">{empty}</p> : null;
    return (
        <div className="market-reader-markdown">
            <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                    a: ({ children, href }) => (
                        <a href={href} target="_blank" rel="noreferrer">
                            {children}
                        </a>
                    ),
                    img: () => null,
                }}
            >
                {normalizeScriptMarkdown(text)}
            </ReactMarkdown>
        </div>
    );
}

function fieldValue(value: string, chips?: string[]) {
    if (chips?.length) {
        return (
            <span className="market-script-field-chips">
                {chips.map((item) => (
                    <span key={item} className="market-script-field-chip">
                        {item}
                    </span>
                ))}
            </span>
        );
    }
    return value || "—";
}

/** 章节正文：分镜控制行不再直接露出 ##、▲、♬、△，而是按镜头卡与字段展示。 */
export function ScriptBody({ text }: { text?: string }) {
    const blocks = splitScriptShots(text || "");
    if (!blocks.length) return <p className="market-reader-empty">本章暂无可展示的正文。</p>;
    return (
        <div className="market-script-body">
            {blocks.map((block, blockIndex) =>
                block.kind === "narrative" ? (
                    <ScriptMarkdown key={`n-${blockIndex}`} text={block.text} />
                ) : (
                    <article key={`shot-${block.index}-${blockIndex}`} className="market-script-shot-card">
                        <header>
                            <span className="market-script-shot-index">分镜 {block.index || "—"}</span>
                            {block.time ? <span className="market-script-shot-time">{block.time}</span> : null}
                            {block.direction ? <span className="market-script-shot-direction">{block.direction}</span> : null}
                        </header>
                        {block.fields.length ? (
                            <dl className="market-script-shot-fields">
                                {block.fields.map((field, fieldIndex) => (
                                    <div key={`${field.label}-${fieldIndex}`}>
                                        <dt>{field.label}</dt>
                                        <dd>{fieldValue(field.value, field.chips)}</dd>
                                    </div>
                                ))}
                            </dl>
                        ) : null}
                        {block.times.length ? (
                            <div className="market-script-shot-times">
                                {block.times.map((time, timeIndex) => (
                                    <p key={`${time.time}-${timeIndex}`}>
                                        <span className="market-script-shot-time">{time.time}</span>
                                        {time.direction ? <span className="market-script-shot-direction">{time.direction}</span> : null}
                                        {time.description ? <span>{time.description}</span> : null}
                                    </p>
                                ))}
                            </div>
                        ) : null}
                        {block.prompt ? (
                            <p className="market-script-shot-note">
                                <Camera className="size-3.5" aria-hidden />
                                <span>
                                    <strong>画面提示：</strong>
                                    {block.prompt.replace(/^(?:AI生成)?画面提示[：:]\s*/, "")}
                                </span>
                            </p>
                        ) : null}
                        {block.sound ? (
                            <p className="market-script-shot-note">
                                <Music2 className="size-3.5" aria-hidden />
                                <span>
                                    <strong>声音：</strong>
                                    {block.sound.replace(/^声音[：:]\s*/, "")}
                                </span>
                            </p>
                        ) : null}
                        {block.description ? <ScriptMarkdown text={block.description} /> : null}
                    </article>
                ),
            )}
        </div>
    );
}
