export type ScriptShotField = { label: string; value: string; chips?: string[] };
export type ScriptTimeLine = { time: string; direction: string; description: string };
export type ScriptShotBlock = {
    kind: "shot";
    index: string;
    time: string;
    direction: string;
    description: string;
    times: ScriptTimeLine[];
    fields: ScriptShotField[];
    prompt: string;
    sound: string;
};
export type ScriptNarrativeBlock = { kind: "narrative"; text: string };
export type ScriptRenderBlock = ScriptNarrativeBlock | ScriptShotBlock;

const SHOT_START = /^【\s*分镜\s*([0-9]*)\s*】\s*(.*)$/;
const FIELD_LINE = /^##\s*([^#]+?)\s*##\s*(.*)$/;
const CHIP_FIELDS = new Set(["角色", "道具"]);

const FIELD_LABELS: Record<string, string> = {
    角色: "角色",
    空间: "空间",
    场景: "空间",
    道具: "道具",
    机位: "机位",
    镜头: "机位",
    机位与镜头: "机位",
    人物站位: "站位",
    镜头画面描述: "画面",
    动作与表情细节: "动作与表情",
};

function chipValue(value: string) {
    return value
        .split(/[、,，/|;；]+/)
        .map((item) => item.trim())
        .filter(Boolean);
}

function fieldLabel(raw: string) {
    const key = raw.replace(/\s+/g, "");
    return FIELD_LABELS[key] || key;
}

function parseTime(line: string) {
    const body = line.replace(/^△+\s*/, "").trim();
    const match = body.match(/^([^\s：:（(]+)\s*(?:[（(]([^）)]*)[）)])?\s*[：:]\s*(.*)$/);
    if (!match) return { time: body, direction: "", description: "" };
    const time = match[1]!.replace(/[—\-~至]/g, "–");
    return { time, direction: match[2]?.trim() || "", description: match[3]?.trim() || "" };
}

/** 把正文拆成叙事段与分镜卡；分镜内的双井号字段、▲画面、♬声音、△时间都转成结构化字段。 */
export function splitScriptShots(text: string): ScriptRenderBlock[] {
    const normalized = (text || "").replace(/\r\n?/g, "\n");
    if (!normalized.trim()) return [];
    const blocks: ScriptRenderBlock[] = [];
    let narrative: string[] = [];
    let shot: ScriptShotBlock | null = null;

    const flushNarrative = () => {
        const value = narrative.join("\n").trim();
        if (value) blocks.push({ kind: "narrative", text: value });
        narrative = [];
    };
    const flushShot = () => {
        if (!shot) return;
        const hasContent = shot.fields.length || shot.prompt || shot.sound || shot.description || shot.times.length;
        if (hasContent) blocks.push(shot);
        shot = null;
    };

    for (const raw of normalized.split("\n")) {
        const line = raw.trim();
        const start = line.match(SHOT_START);
        if (start) {
            flushNarrative();
            flushShot();
            shot = { kind: "shot", index: start[1] || "", time: "", direction: "", description: start[2]?.trim() || "", times: [], fields: [], prompt: "", sound: "" };
            continue;
        }
        if (!shot) {
            narrative.push(raw);
            continue;
        }
        if (!line) continue;
        const field = line.match(FIELD_LINE);
        if (field) {
            const label = fieldLabel(field[1]!);
            const value = field[2]!.trim();
            shot.fields.push({ label, value, chips: CHIP_FIELDS.has(label) ? chipValue(value) : undefined });
            continue;
        }
        if (line.startsWith("▲")) {
            shot.prompt = line.replace(/^▲+\s*/, "").trim();
            continue;
        }
        if (line.startsWith("♬")) {
            shot.sound = line.replace(/^♬+\s*/, "").trim();
            continue;
        }
        if (line.startsWith("△")) {
            const parsed = parseTime(line);
            shot.times.push(parsed);
            if (!shot.time) {
                shot.time = parsed.time;
                shot.direction = parsed.direction;
            }
            continue;
        }
        // 分镜里的自由文本归入描述，避免丢行。
        shot.description = shot.description ? `${shot.description}\n${line}` : line;
    }
    flushShot();
    flushNarrative();
    return blocks;
}

/** 轻量 Markdown 预处理：把 ▲/♬/△ 与双井号字段转成加粗标签，其余交给 ReactMarkdown。 */
export function normalizeScriptMarkdown(text: string): string {
    return (text || "")
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .map((raw) => {
            const line = raw.trimEnd();
            const field = line.match(FIELD_LINE);
            if (field) {
                const label = fieldLabel(field[1]!);
                return `**${label}：** ${field[2]!.trim()}`;
            }
            if (line.trimStart().startsWith("▲")) {
                const body = line.replace(/^\s*▲+\s*/, "").replace(/^(?:AI生成)?画面提示[：:]\s*/i, "");
                return `**画面提示：** ${body}`;
            }
            if (line.trimStart().startsWith("♬")) {
                const body = line.replace(/^\s*♬+\s*/, "").replace(/^声音[：:]\s*/, "");
                return `**声音：** ${body}`;
            }
            if (line.trimStart().startsWith("△")) {
                const parsed = parseTime(line.trim());
                return `**时间：** ${parsed.time}${parsed.direction ? `（${parsed.direction}）` : ""}${parsed.description ? ` ${parsed.description}` : ""}`;
            }
            return line;
        })
        .join("\n");
}
