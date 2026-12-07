/**
 * 剧本 TXT 确定性解析：不调用模型、不改写原文。
 * 生成可编辑草稿、稳定条目标识、公开试读投影与重导入对账结果。
 */

export type ScriptBlock = { id: string; text: string; kind?: string; unrecognized?: boolean };
export type ScriptShot = {
    id: string;
    index: number;
    characters: string[];
    scene: string;
    props: string[];
    camera: string;
    prompt: string;
    sound: string;
    timeRange: string;
    rawLines: string[];
};
export type ScriptChapter = {
    id: string;
    number: number;
    title: string;
    text: string;
    blocks: ScriptBlock[];
    shots: ScriptShot[];
    wordCount: number;
    needsReview?: boolean;
};
export type ScriptOutlineEpisode = { id: string; number: number; title: string; text: string; needsReview?: boolean };
export type ScriptOutlineNode = { id: string; title: string; text: string };
export type ScriptPlanning = { scriptName: string; oneLine: string; outline: string };
export type ScriptCharacter = { id: string; name: string; role: string; description: string; imageResourceId?: string; imageUrl?: string; needsReview?: boolean };
export type ScriptWorldKind = "worldview" | "scene" | "prop" | "relation";
export type ScriptWorldItem = { id: string; kind: ScriptWorldKind; name: string; description: string; imageResourceId?: string; imageUrl?: string; needsReview?: boolean };
export type ScriptUnrecognizedLine = { line: number; text: string; section: string };
export type ScriptBundle = {
    sourceName: string;
    sourceHash: string;
    importedAt?: string;
    planning: ScriptPlanning;
    chapters: ScriptChapter[];
    outlineEpisodes: ScriptOutlineEpisode[];
    outlineNodes: ScriptOutlineNode[];
    characters: ScriptCharacter[];
    worldItems: ScriptWorldItem[];
    unrecognizedLines: ScriptUnrecognizedLine[];
    warnings: string[];
};
export type ScriptChapterSelection = { mode: "full" | "fragment"; startBlockId?: string; endBlockId?: string };
export type ScriptScope = {
    chapters: Record<string, ScriptChapterSelection>;
    outlineEpisodes: string[];
    outlineNodes: string[];
    storyOutlinePublic: boolean;
    planningPublic: boolean;
    characters: string[];
    characterImages: string[];
    worldItems: string[];
    worldImages: string[];
};

export const EMPTY_SCRIPT_SCOPE: ScriptScope = {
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

export function emptyScriptScope(): ScriptScope {
    return {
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
}

function hashText(value: string) {
    let hash = 0x811c9dc5;
    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
}

/** 文件内容指纹：同一文件重复导入时不必覆盖已编辑草稿。 */
export function scriptSourceHash(value: string) {
    return hashText(normalizeText(value));
}

/** 把章节正文按空行拆回段落；保留已有段落 ID，避免无谓的公开范围失效。 */
export function rebuildChapterBlocks(blocks: ScriptBlock[], text: string): ScriptBlock[] {
    const paragraphs = text
        .replace(/\r\n?/g, "\n")
        .split(/\n\s*\n/)
        .map((item) => item.trim())
        .filter(Boolean);
    return paragraphs.map((item, index) => ({
        id: blocks[index]?.id || `block-${index}-${hashText(item)}`,
        text: item,
    }));
}

function stableId(prefix: string, seed: string, used: Set<string>) {
    const base = `${prefix}-${hashText(seed)}`;
    if (!used.has(base)) {
        used.add(base);
        return base;
    }
    let counter = 2;
    while (used.has(`${base}-${counter}`)) counter += 1;
    const value = `${base}-${counter}`;
    used.add(value);
    return value;
}

function normalizeKey(value: string) {
    return value.toLowerCase().replace(/[\s:：、，,。.·\-—()（）【】\[\]]/g, "");
}

const CN_DIGITS: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

export function parseScriptNumber(value: string): number {
    const text = value.trim();
    if (/^\d+$/.test(text)) return Number(text);
    let total = 0;
    let current = 0;
    for (const char of text) {
        if (char in CN_DIGITS) {
            current = CN_DIGITS[char]!;
        } else if (char in CN_UNITS) {
            const unit = CN_UNITS[char]!;
            total += (current || 1) * unit;
            current = 0;
        } else {
            return 0;
        }
    }
    return total + current;
}

const EPISODE_HEADING = /^第\s*([0-9一二三四五六七八九十百千零两]+)\s*[集章]\s*(?:[：:、.\-—]\s*)?(.*)$/;
const TOP_SECTION = /^#{1,2}\s+(.+?)\s*$/;
const SUB_HEADING = /^###\s*(.+?)\s*$/;
const SHOT_START = /^【\s*分镜\s*([0-9]*)\s*】/;

function stripHeadingMarks(value: string) {
    return value
        .replace(/^#+\s*/, "")
        .replace(/\s*#+$/, "")
        .trim();
}

function sectionKind(name: string): "planning" | "outline" | "characters" | "world" | "body" | "unknown" {
    const compact = name.replace(/\s+/g, "");
    if (compact.includes("剧本策划") || compact.includes("策划")) return "planning";
    if (compact.includes("剧本大纲") || compact === "大纲" || compact.includes("故事大纲")) return "outline";
    if (compact.includes("角色设定") || compact === "角色") return "characters";
    if (compact.includes("世界设定") || compact.includes("世界观")) return "world";
    if (compact.includes("剧本正文") || compact.includes("正文") || /[0-9一二三四五六七八九十百]+[-—~至到][0-9一二三四五六七八九十百]+集/.test(compact)) return "body";
    return "unknown";
}

function cleanName(value: string) {
    return value
        .replace(/^(角色|人物|场景|道具|关系|世界观)\s*[：:、.\-—]?\s*/, "")
        .replace(/^[0-9一二三四五六七八九十百]+[、.\-—：:]?\s*/, "")
        .trim();
}

function splitList(value: string) {
    return value
        .split(/[、,，/|;；\s]+/)
        .map((item) => item.trim())
        .filter(Boolean);
}

function parsePlanning(lines: string[], warnings: string[]) {
    const planning: ScriptPlanning = { scriptName: "", oneLine: "", outline: "" };
    let field: keyof ScriptPlanning | "" = "";
    const push = (line: string) => {
        if (!field) {
            if (!planning.outline) planning.outline = line;
            else planning.outline += `\n${line}`;
            return;
        }
        planning[field] = planning[field] ? `${planning[field]}\n${line}` : line;
    };
    for (const raw of lines) {
        const line = raw.trim();
        if (!line) {
            if (field) planning[field] += "\n";
            continue;
        }
        const match = line.match(/^(剧本名称|剧名|作品名称|一句话(?:简介)?|卖点|故事大纲|故事梗概|大纲|简介)\s*[:：]\s*(.*)$/);
        if (match) {
            const label = match[1]!;
            field = label === "剧本名称" || label === "剧名" || label === "作品名称" ? "scriptName" : label === "一句话" || label === "一句话简介" || label === "卖点" ? "oneLine" : "outline";
            if (match[2]!.trim()) planning[field] = planning[field] ? `${planning[field]}\n${match[2]!.trim()}` : match[2]!.trim();
            continue;
        }
        push(line);
    }
    planning.scriptName = planning.scriptName.trim();
    planning.oneLine = planning.oneLine.trim();
    planning.outline = planning.outline.trim();
    if (!planning.scriptName && !planning.oneLine && !planning.outline) warnings.push("策划区块没有识别到可用字段");
    return planning;
}

function parseOutline(lines: string[], warnings: string[]) {
    const episodes: ScriptOutlineEpisode[] = [];
    const nodes: ScriptOutlineNode[] = [];
    const used = new Set<string>();
    let current: { kind: "episode" | "node"; title: string; number: number; lines: string[]; id: string } | null = null;
    const flush = () => {
        if (!current) return;
        const text = current.lines.join("\n").trim();
        if (current.kind === "episode") {
            episodes.push({ id: current.id, number: current.number, title: current.title, text });
        } else {
            nodes.push({ id: current.id, title: current.title, text });
        }
        current = null;
    };
    const preamble: string[] = [];
    for (const raw of lines) {
        const heading = raw.match(SUB_HEADING);
        if (heading) {
            flush();
            const title = stripHeadingMarks(heading[1]!);
            const episode = title.match(EPISODE_HEADING);
            if (episode) {
                const number = parseScriptNumber(episode[1]!);
                let id = number > 0 ? `ol-${number}` : stableId("ol", title, used);
                if (number > 0 && used.has(id)) {
                    id = stableId("ol", title, used);
                    warnings.push(`大纲出现重复集号或标题：${title}`);
                } else if (number > 0) {
                    used.add(id);
                }
                current = { kind: "episode", title: episode[2]?.trim() || title, number, lines: [], id };
            } else {
                current = { kind: "node", title, number: 0, lines: [], id: stableId("node", title, used) };
            }
            continue;
        }
        if (current) current.lines.push(raw);
        else if (raw.trim()) preamble.push(raw);
    }
    flush();
    if (episodes.length === 0 && nodes.length === 0 && preamble.some((line) => line.trim())) {
        nodes.push({ id: stableId("node", "大纲", used), title: "大纲", text: preamble.join("\n").trim() });
    }
    return { episodes, nodes, preamble: preamble.join("\n").trim() };
}

function parseCharacters(lines: string[], warnings: string[]) {
    const characters: ScriptCharacter[] = [];
    const used = new Set<string>();
    let current: { name: string; role: string; descriptionLines: string[]; id: string } | null = null;
    const flush = () => {
        if (!current) return;
        const description = current.descriptionLines.join("\n").trim();
        characters.push({
            id: current.id,
            name: current.name,
            role: current.role.trim(),
            description,
        });
        current = null;
    };
    for (const raw of lines) {
        const heading = raw.match(SUB_HEADING);
        if (heading) {
            flush();
            const name = cleanName(stripHeadingMarks(heading[1]!));
            if (!name) continue;
            current = { name, role: "", descriptionLines: [], id: stableId("char", normalizeKey(name), used) };
            continue;
        }
        if (!current) {
            if (raw.trim()) warnings.push(`角色区块存在未归属内容：${raw.trim().slice(0, 40)}`);
            continue;
        }
        const line = raw.trim();
        const field = line.match(/^(定位|身份|角色定位|身份定位|标签)\s*[:：]\s*(.*)$/);
        if (field) {
            current.role = field[2]!.trim();
            continue;
        }
        const description = line.match(/^(描述|简介|人设|人物设定|角色设定|设定)\s*[:：]\s*(.*)$/);
        if (description) {
            if (description[2]!.trim()) current.descriptionLines.push(description[2]!.trim());
            continue;
        }
        current.descriptionLines.push(raw);
    }
    flush();
    return characters;
}

function parseWorld(lines: string[], warnings: string[]) {
    const items: ScriptWorldItem[] = [];
    const used = new Set<string>();
    let current: { kind: ScriptWorldKind; name: string; lines: string[]; id: string } | null = null;
    const flush = () => {
        if (!current) return;
        const description = current.lines.join("\n").trim();
        items.push({ id: current.id, kind: current.kind, name: current.name, description });
        current = null;
    };
    for (const raw of lines) {
        const heading = raw.match(SUB_HEADING);
        if (heading) {
            flush();
            const title = stripHeadingMarks(heading[1]!);
            const kind: ScriptWorldKind = title.startsWith("世界观") ? "worldview" : title.startsWith("道具") ? "prop" : title.startsWith("关系") || title.includes("人物关系") ? "relation" : "scene";
            const name = kind === "worldview" ? "世界观" : cleanName(title);
            if (!name) continue;
            current = { kind, name, lines: [], id: stableId(`world-${kind}`, normalizeKey(name), used) };
            continue;
        }
        if (!current) {
            if (raw.trim()) warnings.push(`世界设定存在未归属内容：${raw.trim().slice(0, 40)}`);
            continue;
        }
        const field = raw.trim().match(/^(描述|设定|简介|说明)\s*[:：]\s*(.*)$/);
        if (field) {
            if (field[2]!.trim()) current.lines.push(field[2]!.trim());
            continue;
        }
        current.lines.push(raw);
    }
    flush();
    return items;
}

function parseShots(lines: string[], chapterId: string) {
    const shots: ScriptShot[] = [];
    let current: { index: number; lines: string[] } | null = null;
    let running = 0;
    const flush = () => {
        if (!current) return;
        running += 1;
        const characters: string[] = [];
        const props: string[] = [];
        let scene = "";
        let camera = "";
        let prompt = "";
        let sound = "";
        let timeRange = "";
        for (const raw of current.lines) {
            const line = raw.trim();
            const role = line.match(/^##\s*角色\s*##\s*(.*)$/);
            if (role) {
                characters.push(...splitList(role[1] || ""));
                continue;
            }
            const space = line.match(/^##\s*(?:空间|场景)\s*##\s*(.*)$/);
            if (space) {
                scene = space[1]?.trim() || scene;
                continue;
            }
            const prop = line.match(/^##\s*道具\s*##\s*(.*)$/);
            if (prop) {
                props.push(...splitList(prop[1] || ""));
                continue;
            }
            const cameraMatch = line.match(/^##\s*(?:机位|镜头)\s*##\s*(.*)$/);
            if (cameraMatch) {
                camera = cameraMatch[1]?.trim() || camera;
                continue;
            }
            if (line.startsWith("▲")) {
                prompt = line.replace(/^▲+\s*/, "").trim() || prompt;
                continue;
            }
            if (line.startsWith("♬")) {
                sound = line.replace(/^♬+\s*/, "").trim() || sound;
                continue;
            }
            const time = line.match(/^△\s*(.*)$/);
            if (time) {
                timeRange = time[1]?.trim() || timeRange;
                continue;
            }
        }
        const index = current.index > 0 ? current.index : running;
        shots.push({
            id: `shot-${chapterId}-${index}-${running}`,
            index,
            characters,
            scene,
            props,
            camera,
            prompt,
            sound,
            timeRange,
            rawLines: current.lines,
        });
        current = null;
    };
    for (const raw of lines) {
        const header = raw.match(SHOT_START);
        if (header) {
            flush();
            current = { index: Number(header[1]) || 0, lines: [raw] };
            continue;
        }
        if (current) current.lines.push(raw);
    }
    flush();
    return shots;
}

function chapterBlocks(chapterId: string, lines: string[]): ScriptBlock[] {
    const paragraphs: string[] = [];
    let buffer: string[] = [];
    const flush = () => {
        const text = buffer.join("\n").trim();
        if (text) paragraphs.push(text);
        buffer = [];
    };
    for (const line of lines) {
        if (line.trim()) buffer.push(line);
        else flush();
    }
    flush();
    if (!paragraphs.length) {
        const text = lines.join("\n").trim();
        if (text) paragraphs.push(text);
    }
    return paragraphs.map((text, index) => ({ id: `block-${chapterId}-${index}`, text }));
}

function parseBodySection(lines: string[], warnings: string[]) {
    const chapters: ScriptChapter[] = [];
    const used = new Set<string>();
    let current: { number: number; title: string; lines: string[]; id: string } | null = null;
    let preamble: string[] = [];
    const flush = () => {
        if (!current) return;
        const text = current.lines.join("\n").trim();
        if (!text) {
            warnings.push(`第${current.number || "?"}集正文为空`);
            current = null;
            return;
        }
        const chapter: ScriptChapter = {
            id: current.id,
            number: current.number,
            title: current.title,
            text,
            blocks: chapterBlocks(current.id, current.lines),
            shots: parseShots(current.lines, current.id),
            wordCount: text.replace(/\s/g, "").length,
        };
        chapters.push(chapter);
        current = null;
    };
    for (const raw of lines) {
        const line = raw.trim();
        // 正文集号优先取 ### 标题；裸标题必须带分隔符或空格，避免把“第1集正文：……”当标题。
        const heading = line.match(/^###\s*(第\s*([0-9一二三四五六七八九十百千零两]+)\s*[集章]\s*(?:[：:、.\-—]\s*)?(.*))$/) || line.match(/^(第\s*([0-9一二三四五六七八九十百千零两]+)\s*[集章](?:\s*[：:、.\-—]\s*|\s+)(.*))$/);
        if (heading) {
            flush();
            const number = parseScriptNumber(heading[2]!);
            const title = heading[3]?.trim() || heading[1]!;
            let id = number > 0 ? `ch-${number}` : stableId("ch", title, used);
            if (number > 0 && used.has(id)) {
                id = stableId("ch", title, used);
                warnings.push(`正文出现重复集号：第${number || "?"}集`);
            } else if (number > 0) {
                used.add(id);
            }
            current = { number, title, lines: [], id };
            continue;
        }
        if (current) current.lines.push(raw);
        else if (raw.trim()) preamble.push(raw);
    }
    flush();
    return { chapters, preamble: preamble.join("\n").trim() };
}

function normalizeText(raw: string) {
    const withoutBom = raw.replace(/^\uFEFF/, "");
    return withoutBom.replace(/\r\n?/g, "\n");
}

export type ScriptParseResult = {
    bundle: ScriptBundle;
    summary: ScriptImportSummary;
    reconciledScope?: ScriptScope;
    issues?: string[];
};

export type ScriptImportSummary = {
    chapters: number;
    outlineEpisodes: number;
    outlineNodes: number;
    shots: number;
    characters: number;
    scenes: number;
    worldItems: number;
    props: number;
    relations: number;
    needsReview: number;
};

export function scriptImportSummary(bundle: ScriptBundle): ScriptImportSummary {
    return {
        chapters: bundle.chapters.length,
        outlineEpisodes: bundle.outlineEpisodes.length,
        outlineNodes: bundle.outlineNodes.length,
        shots: bundle.chapters.reduce((total, chapter) => total + chapter.shots.length, 0),
        characters: bundle.characters.length,
        scenes: bundle.worldItems.filter((item) => item.kind === "scene").length,
        worldItems: bundle.worldItems.length,
        props: bundle.worldItems.filter((item) => item.kind === "prop").length,
        relations: bundle.worldItems.filter((item) => item.kind === "relation").length,
        needsReview: countNeedsReview(bundle),
    };
}

function countNeedsReview(bundle: ScriptBundle) {
    return (
        bundle.chapters.filter((item) => item.needsReview).length +
        bundle.outlineEpisodes.filter((item) => item.needsReview).length +
        bundle.characters.filter((item) => item.needsReview).length +
        bundle.worldItems.filter((item) => item.needsReview).length
    );
}

export function parseScriptTxt(raw: string, sourceName: string, sourceHash: string, previous?: { bundle: ScriptBundle; scope: ScriptScope }): ScriptParseResult {
    const warnings: string[] = [];
    const unrecognizedLines: ScriptUnrecognizedLine[] = [];
    const text = normalizeText(raw);
    const lines = text.split("\n");
    if (!text.trim()) {
        const bundle: ScriptBundle = {
            sourceName,
            sourceHash,
            importedAt: new Date().toISOString(),
            planning: { scriptName: "", oneLine: "", outline: "" },
            chapters: [],
            outlineEpisodes: [],
            outlineNodes: [],
            characters: [],
            worldItems: [],
            unrecognizedLines: [],
            warnings: ["文件为空，没有可识别内容"],
        };
        return { bundle, summary: scriptImportSummary(bundle) };
    }
    type Section = { name: string; kind: ReturnType<typeof sectionKind>; lines: string[] };
    const sections: Section[] = [];
    let current: Section | null = null;
    lines.forEach((line, index) => {
        const section = line.match(TOP_SECTION);
        if (section && !line.trim().endsWith("##")) {
            const name = stripHeadingMarks(section[1]!);
            current = { name, kind: sectionKind(name), lines: [] };
            sections.push(current);
            return;
        }
        if (!current) {
            if (line.trim()) unrecognizedLines.push({ line: index + 1, text: line, section: "文件开头" });
            return;
        }
        current.lines.push(line);
    });
    if (!sections.length) {
        const fallbackLines = lines.map((line, index) => ({ line: index + 1, text: line }));
        const chapterId = "ch-full";
        const bodyText = text.trim();
        const bundle: ScriptBundle = {
            sourceName,
            sourceHash,
            importedAt: new Date().toISOString(),
            planning: { scriptName: "", oneLine: "", outline: "" },
            chapters: [
                {
                    id: chapterId,
                    number: 0,
                    title: "全文",
                    text: bodyText,
                    blocks: chapterBlocks(chapterId, lines),
                    shots: parseShots(lines, chapterId),
                    wordCount: bodyText.replace(/\s/g, "").length,
                },
            ],
            outlineEpisodes: [],
            outlineNodes: [],
            characters: [],
            worldItems: [],
            unrecognizedLines: fallbackLines.map((item) => ({ line: item.line, text: item.text, section: "无结构正文" })),
            warnings: ["没有识别到策划/大纲/正文区块，已作为单段草稿保留全文"],
        };
        return { bundle, summary: scriptImportSummary(bundle) };
    }
    let planning: ScriptPlanning = { scriptName: "", oneLine: "", outline: "" };
    let outlineEpisodes: ScriptOutlineEpisode[] = [];
    let outlineNodes: ScriptOutlineNode[] = [];
    const chapters: ScriptChapter[] = [];
    let characters: ScriptCharacter[] = [];
    let worldItems: ScriptWorldItem[] = [];
    const outlineUsed = new Set<string>();
    for (const section of sections) {
        if (section.kind === "planning") {
            planning = parsePlanning(section.lines, warnings);
            continue;
        }
        if (section.kind === "outline") {
            const parsed = parseOutline(section.lines, warnings);
            if (parsed.preamble) planning.outline = planning.outline ? `${planning.outline}\n${parsed.preamble}` : parsed.preamble;
            if (parsed.episodes.length) {
                outlineEpisodes = parsed.episodes;
                parsed.episodes.forEach((item) => outlineUsed.add(item.id));
            }
            if (parsed.nodes.length) outlineNodes = parsed.nodes;
            continue;
        }
        if (section.kind === "characters") {
            characters = characters.concat(parseCharacters(section.lines, warnings));
            continue;
        }
        if (section.kind === "world") {
            worldItems = worldItems.concat(parseWorld(section.lines, warnings));
            continue;
        }
        if (section.kind === "body") {
            const parsed = parseBodySection(section.lines, warnings);
            if (parsed.chapters.length) chapters.push(...parsed.chapters);
            else if (parsed.preamble) {
                warnings.push(`正文区块「${section.name}」没有识别到集号`);
                unrecognizedLines.push({ line: 1, text: parsed.preamble.slice(0, 200), section: section.name });
            }
            continue;
        }
        if (section.name.trim()) {
            section.lines.forEach((line, index) => {
                if (line.trim()) unrecognizedLines.push({ line: index + 1, text: line, section: section.name });
            });
            warnings.push(`未识别区块：${section.name}`);
        }
    }
    if (!chapters.length) {
        warnings.push("没有识别到正文章节；可继续手填或作为单段草稿");
    }
    const bundle: ScriptBundle = {
        sourceName,
        sourceHash,
        importedAt: new Date().toISOString(),
        planning,
        chapters,
        outlineEpisodes,
        outlineNodes,
        characters,
        worldItems,
        unrecognizedLines,
        warnings,
    };
    if (previous) {
        const reconciled = reconcileScriptBundle(previous.bundle, bundle, previous.scope);
        return { bundle: reconciled.bundle, summary: scriptImportSummary(reconciled.bundle), reconciledScope: reconciled.scope, issues: reconciled.issues };
    }
    return { bundle, summary: scriptImportSummary(bundle) };
}

/** 不同文件的重新导入：按集号/名称匹配稳定标识，保留配图与公开选择，标记待核对项。 */
export function reconcileScriptBundle(previous: ScriptBundle, next: ScriptBundle, previousScope: ScriptScope): { bundle: ScriptBundle; scope: ScriptScope; issues: string[] } {
    const issues: string[] = [];
    const chapterByNumber = new Map<number, ScriptChapter>();
    const chapterByTitle = new Map<string, ScriptChapter>();
    previous.chapters.forEach((chapter) => {
        if (chapter.number > 0 && !chapterByNumber.has(chapter.number)) chapterByNumber.set(chapter.number, chapter);
        const key = normalizeKey(chapter.title);
        if (key && !chapterByTitle.has(key)) chapterByTitle.set(key, chapter);
    });
    next.chapters = next.chapters.map((chapter) => {
        const same = chapter.number > 0 ? chapterByNumber.get(chapter.number) : undefined;
        const sameTitle = !same ? chapterByTitle.get(normalizeKey(chapter.title)) : undefined;
        const matched = same || sameTitle;
        if (!matched) return chapter;
        const changed = normalizeKey(matched.text) !== normalizeKey(chapter.text);
        if (same && normalizeKey(matched.title) !== normalizeKey(chapter.title)) issues.push(`第${chapter.number}集标题已变更，请核对`);
        return { ...chapter, id: matched.id, needsReview: changed || Boolean(same && normalizeKey(matched.title) !== normalizeKey(chapter.title)) };
    });
    const usedOutline = new Set<string>();
    next.outlineEpisodes = next.outlineEpisodes.map((episode) => {
        const same = previous.outlineEpisodes.find((item) => episode.number > 0 && item.number === episode.number);
        if (!same) return episode;
        usedOutline.add(same.id);
        return { ...episode, id: same.id };
    });
    next.outlineNodes = next.outlineNodes.map((node) => {
        const same = previous.outlineNodes.find((item) => normalizeKey(item.title) === normalizeKey(node.title));
        return same ? { ...node, id: same.id } : node;
    });
    next.characters = next.characters.map((character) => {
        const same = previous.characters.find((item) => normalizeKey(item.name) === normalizeKey(character.name));
        return same ? { ...character, id: same.id, imageResourceId: same.imageResourceId } : character;
    });
    next.worldItems = next.worldItems.map((item) => {
        const same = previous.worldItems.find((entry) => entry.kind === item.kind && normalizeKey(entry.name) === normalizeKey(item.name));
        return same ? { ...item, id: same.id, imageResourceId: same.imageResourceId } : item;
    });
    const chapterIds = new Set(next.chapters.map((chapter) => chapter.id));
    const chapterMap = new Map(next.chapters.map((chapter) => [chapter.id, chapter]));
    const previousMap = new Map(previous.chapters.map((chapter) => [chapter.id, chapter]));
    const chapters: ScriptScope["chapters"] = {};
    for (const [chapterId, selection] of Object.entries(previousScope.chapters)) {
        if (!chapterIds.has(chapterId)) continue;
        const chapter = chapterMap.get(chapterId)!;
        const previousChapter = previousMap.get(chapterId);
        const changed = previousChapter ? normalizeKey(previousChapter.text) !== normalizeKey(chapter.text) : false;
        if (changed) {
            issues.push(`第${chapter.number || "?"}集内容已变化，公开试读选择需重新确认`);
            continue;
        }
        if (selection.mode === "fragment") {
            const start = selection.startBlockId ? chapter.blocks.findIndex((block) => block.id === selection.startBlockId) : -1;
            const end = selection.endBlockId ? chapter.blocks.findIndex((block) => block.id === selection.endBlockId) : -1;
            if (start < 0 || end < start) {
                issues.push(`第${chapter.number || "?"}集片段边界已失效`);
                continue;
            }
        }
        chapters[chapterId] = selection;
    }
    const characterIds = new Set(next.characters.map((item) => item.id));
    const worldIds = new Set(next.worldItems.map((item) => item.id));
    const scope: ScriptScope = {
        ...previousScope,
        chapters,
        outlineEpisodes: previousScope.outlineEpisodes.filter((id) => next.outlineEpisodes.some((item) => item.id === id)),
        outlineNodes: previousScope.outlineNodes.filter((id) => next.outlineNodes.some((item) => item.id === id)),
        characters: previousScope.characters.filter((id) => characterIds.has(id)),
        characterImages: previousScope.characterImages.filter((id) => characterIds.has(id)),
        worldItems: previousScope.worldItems.filter((id) => worldIds.has(id)),
        worldImages: previousScope.worldImages.filter((id) => worldIds.has(id)),
    };
    return { bundle: next, scope, issues };
}

export type ScriptScopeSummary = {
    selectedChapters: number;
    selectedFragments: number;
    selectedOutlineEpisodes: number;
    selectedOutlineNodes: number;
    selectedCharacters: number;
    selectedCharacterImages: number;
    selectedWorldItems: number;
    selectedWorldImages: number;
    totalChapters: number;
};

export function scriptScopeSummary(bundle: ScriptBundle, scope: ScriptScope): ScriptScopeSummary {
    const validChapterSelections = Object.entries(scope.chapters)
        .filter(([id]) => bundle.chapters.some((chapter) => chapter.id === id))
        .map(([, selection]) => selection);
    return {
        selectedChapters: validChapterSelections.length,
        selectedFragments: validChapterSelections.filter((selection) => selection.mode === "fragment").length,
        selectedOutlineEpisodes: scope.outlineEpisodes.filter((id) => bundle.outlineEpisodes.some((item) => item.id === id)).length,
        selectedOutlineNodes: scope.outlineNodes.filter((id) => bundle.outlineNodes.some((item) => item.id === id)).length,
        selectedCharacters: scope.characters.filter((id) => bundle.characters.some((item) => item.id === id)).length,
        selectedCharacterImages: scope.characterImages.filter((id) => bundle.characters.some((item) => item.id === id)).length,
        selectedWorldItems: scope.worldItems.filter((id) => bundle.worldItems.some((item) => item.id === id)).length,
        selectedWorldImages: scope.worldImages.filter((id) => bundle.worldItems.some((item) => item.id === id)).length,
        totalChapters: bundle.chapters.length,
    };
}

export type ScriptPublicSummary = {
    chapters: number;
    fragments: number;
    outlineEpisodes: number;
    outlineNodes: number;
    characters: number;
    characterImages: number;
    worldItems: number;
    worldImages: number;
    shots: number;
};

/** 公开投影：只保留明确选中的章节/片段、资料与图片；未选标题和正文不会进入结果。 */
export function projectScriptPublicBundle(bundle: ScriptBundle, scope: ScriptScope, imageUrl?: (resourceId: string) => string): { bundle: ScriptBundle; summary: ScriptPublicSummary } {
    const chapters: ScriptChapter[] = [];
    for (const chapter of bundle.chapters) {
        const selection = scope.chapters[chapter.id];
        if (!selection) continue;
        if (selection.mode === "fragment") {
            const start = selection.startBlockId ? chapter.blocks.findIndex((block) => block.id === selection.startBlockId) : -1;
            const end = selection.endBlockId ? chapter.blocks.findIndex((block) => block.id === selection.endBlockId) : -1;
            if (start < 0 || end < start) continue;
            const blocks = chapter.blocks.slice(start, end + 1);
            const text = blocks.map((block) => block.text).join("\n\n");
            chapters.push({ ...chapter, text, blocks, shots: [] });
        } else {
            chapters.push(chapter);
        }
    }
    const outlineEpisodes = bundle.outlineEpisodes.filter((item) => scope.outlineEpisodes.includes(item.id));
    const outlineNodes = bundle.outlineNodes.filter((item) => scope.outlineNodes.includes(item.id));
    const characters = bundle.characters
        .filter((item) => scope.characters.includes(item.id))
        .map((item) => ({
            ...item,
            imageUrl: item.imageResourceId && scope.characterImages.includes(item.id) ? (imageUrl ? imageUrl(item.imageResourceId) : item.imageUrl) : undefined,
            imageResourceId: item.imageResourceId && scope.characterImages.includes(item.id) ? item.imageResourceId : undefined,
        }));
    const worldItems = bundle.worldItems
        .filter((item) => scope.worldItems.includes(item.id))
        .map((item) => ({
            ...item,
            imageUrl: item.imageResourceId && scope.worldImages.includes(item.id) ? (imageUrl ? imageUrl(item.imageResourceId) : item.imageUrl) : undefined,
            imageResourceId: item.imageResourceId && scope.worldImages.includes(item.id) ? item.imageResourceId : undefined,
        }));
    const planning: ScriptPlanning = {
        scriptName: scope.planningPublic ? bundle.planning.scriptName : "",
        oneLine: scope.planningPublic ? bundle.planning.oneLine : "",
        outline: scope.storyOutlinePublic ? bundle.planning.outline : "",
    };
    const publicBundle: ScriptBundle = {
        sourceName: "",
        sourceHash: "",
        planning,
        chapters,
        outlineEpisodes,
        outlineNodes,
        characters,
        worldItems,
        unrecognizedLines: [],
        warnings: [],
    };
    return {
        bundle: publicBundle,
        summary: {
            chapters: chapters.length,
            fragments: Object.values(scope.chapters).filter((selection) => selection.mode === "fragment").length,
            outlineEpisodes: outlineEpisodes.length,
            outlineNodes: outlineNodes.length,
            characters: characters.length,
            characterImages: characters.filter((item) => item.imageUrl).length,
            worldItems: worldItems.length,
            worldImages: worldItems.filter((item) => item.imageUrl).length,
            shots: chapters.reduce((total, chapter) => total + chapter.shots.length, 0),
        },
    };
}

export function chapterSelectionText(chapter: ScriptChapter, selection?: ScriptChapterSelection) {
    if (!selection) return "";
    if (selection.mode === "full") return chapter.text;
    const start = selection.startBlockId ? chapter.blocks.findIndex((block) => block.id === selection.startBlockId) : -1;
    const end = selection.endBlockId ? chapter.blocks.findIndex((block) => block.id === selection.endBlockId) : -1;
    if (start < 0 || end < start) return "";
    return chapter.blocks
        .slice(start, end + 1)
        .map((block) => block.text)
        .join("\n\n");
}
