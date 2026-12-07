import { describe, expect, test } from "bun:test";

import { EMPTY_SCRIPT_SCOPE, emptyScriptScope, parseScriptNumber, parseScriptTxt, projectScriptPublicBundle, reconcileScriptBundle, scriptImportSummary, scriptScopeSummary, type ScriptBundle } from "@/lib/marketplace/script-import";

function buildFixtureText() {
    const lines: string[] = [];
    lines.push("# 剧本策划", "剧本名称：末日危途：机械师的堡垒", "一句话：末日废土里，一个机械师用一座堡垒守住最后的火光。", "故事大纲：白屿在废墟中修复堡垒，晏沉带来外敌消息，众人从互相猜疑到并肩作战。", "");
    lines.push("## 剧本大纲");
    for (let index = 1; index <= 20; index += 1) {
        lines.push(`### 第${index}集：${index === 1 ? "炮灰的觉醒" : index === 20 ? "火光共鸣" : `堡垒的第${index}夜`}`);
        lines.push(`第${index}集大纲：白屿在堡垒第 ${index} 层处理危机，晏沉与林婉的选择推动主线。`);
        lines.push("");
    }
    lines.push("### 剧情节点：堡垒陷落", "中段危机：堡垒外墙被攻破，白屿必须放弃一层防线。", "");
    lines.push("### 剧情节点：机械之心", "白屿修复核心引擎，确认机械也能保护人。", "");
    lines.push("### 剧情节点：火光共鸣", "结局：众人点亮堡垒，向废土发出信号。", "");
    lines.push("## 角色设定");
    const characters = [
        ["白屿", "机械师", "堡垒的建造者，沉默、执着，把所有情绪都藏进工具箱。"],
        ["晏沉", "侦察兵", "从废土归来的侦察兵，带着外敌情报和一张旧地图。"],
        ["林婉", "医生", "堡垒里唯一的医生，负责伤员，也负责记录每个人的名字。"],
        ["苏曼", "工程师", "负责能源系统，理性、锋利，在关键时刻选择留下。"],
    ];
    for (const [name, role, description] of characters) {
        lines.push(`### ${name}`, `定位：${role}`, `描述：${description}`, "");
    }
    lines.push("## 世界设定");
    lines.push("### 世界观", "末日后的世界被沙暴与辐射分割，堡垒是人类最后的聚居点。", "");
    for (let index = 1; index <= 16; index += 1) {
        lines.push(`### 场景${index}：${index === 1 ? "废弃车库" : index === 16 ? "顶层火光台" : `堡垒第${index}层`}`, `场景描述：第 ${index} 层有金属回廊、旧灯和堆叠的零件。`, "");
    }
    for (let index = 1; index <= 3; index += 1) {
        lines.push(`### 道具${index}：${index === 1 ? "旧扳手" : index === 2 ? "能源核心" : "信号灯"}`, `道具描述：道具 ${index} 是堡垒运转的关键。`, "");
    }
    for (let index = 1; index <= 3; index += 1) {
        lines.push(`### 关系${index}：${index === 1 ? "白屿与晏沉" : index === 2 ? "林婉与苏曼" : "众人与堡垒"}`, `关系描述：关系 ${index} 在危机中发生变化。`, "");
    }
    let shots = 0;
    const bodySections = [
        { title: "## 1-5集剧本正文", from: 1, to: 5 },
        { title: "## 6-10集剧本正文", from: 6, to: 10 },
        { title: "## 11-15集剧本正文", from: 11, to: 15 },
        { title: "## 16-20集剧本正文", from: 16, to: 20 },
    ];
    for (const section of bodySections) {
        lines.push(section.title);
        for (let index = section.from; index <= section.to; index += 1) {
            lines.push(`### 第${index}集：${index === 1 ? "炮灰的觉醒" : index === 20 ? "火光共鸣" : `堡垒的第${index}夜`}`);
            lines.push(`第${index}集正文：沙暴压过堡垒外墙，白屿提着工具箱走进第 ${index} 层。`);
            const shotCount = index <= 7 ? 5 : 4;
            for (let shot = 1; shot <= shotCount; shot += 1) {
                shots += 1;
                const number = String(shots).padStart(2, "0");
                lines.push(`【分镜${number}】`);
                lines.push("##角色##白屿、晏沉");
                lines.push("##空间##堡垒回廊");
                lines.push("##道具##旧扳手、信号灯");
                lines.push("##机位##手持跟拍");
                lines.push("▲AI生成画面提示：冷蓝金属回廊，沙尘从破口灌入，白屿逆光前行。");
                lines.push("♬声音：低频风声与金属敲击");
                lines.push(`△0–${shot % 2 === 0 ? 6 : 5}秒`);
                lines.push(`白屿：第 ${index} 层还能撑多久？`);
                lines.push("晏沉：只要灯还亮着，就有人会来。");
                lines.push("▲AI生成画面提示：两人穿过回廊，灯一盏盏亮起。");
                lines.push("");
            }
            lines.push("");
        }
    }
    return lines.join("\n");
}

const FILE_NAME = "末日危途：机械师的堡垒.txt";
const HASH = "fixture-hash";

describe("script txt import", () => {
    test("parses full structured sample with expected counts", () => {
        const text = buildFixtureText();
        const result = parseScriptTxt(text, FILE_NAME, HASH);
        const summary = scriptImportSummary(result.bundle);
        expect(summary.chapters).toBe(20);
        expect(summary.outlineEpisodes).toBe(20);
        expect(summary.outlineNodes).toBe(3);
        expect(summary.shots).toBe(87);
        expect(summary.characters).toBe(4);
        expect(summary.scenes).toBe(16);
        expect(summary.worldItems).toBe(23);
        expect(summary.props).toBe(3);
        expect(summary.relations).toBe(3);
        expect(result.bundle.chapters[0]!.number).toBe(1);
        expect(result.bundle.chapters[0]!.title).toBe("炮灰的觉醒");
        expect(result.bundle.chapters[19]!.number).toBe(20);
        expect(result.bundle.chapters[19]!.title).toBe("火光共鸣");
        expect(result.bundle.chapters[0]!.title).not.toBe(result.bundle.chapters[1]!.title);
        expect(result.bundle.sourceName).toBe(FILE_NAME);
        expect(result.bundle.warnings.length).toBe(0);
        expect(result.bundle.unrecognizedLines.length).toBe(0);
        expect(result.bundle.planning.scriptName).toContain("机械师");
        expect(result.bundle.outlineEpisodes[0]!.text).toContain("第1集大纲");
        expect(result.bundle.characters[0]!.role).toBe("机械师");
        expect(result.bundle.worldItems.filter((item) => item.kind === "worldview")).toHaveLength(1);
        expect(result.bundle.chapters[0]!.shots[0]!.characters).toEqual(["白屿", "晏沉"]);
        expect(result.bundle.chapters[0]!.shots[0]!.timeRange).toBe("0–5秒");
    });

    test("handles BOM and CRLF without changing counts", () => {
        const text = `\uFEFF${buildFixtureText().replace(/\n/g, "\r\n")}`;
        const result = parseScriptTxt(text, FILE_NAME, HASH);
        expect(scriptImportSummary(result.bundle).chapters).toBe(20);
        expect(scriptImportSummary(result.bundle).shots).toBe(87);
        expect(result.bundle.chapters[0]!.text).not.toContain("\r");
    });

    test("keeps unstructured text as a single editable draft", () => {
        const result = parseScriptTxt("雨夜。\n旧剧院门口只有一盏灯。\n\n没有人知道录音带里是谁的声音。", "plain.txt", "plain-hash");
        expect(result.bundle.chapters).toHaveLength(1);
        expect(result.bundle.chapters[0]!.title).toBe("全文");
        expect(result.bundle.chapters[0]!.blocks.length).toBeGreaterThan(0);
        expect(result.bundle.warnings.length).toBeGreaterThan(0);
    });

    test("empty file reports a clear status", () => {
        const result = parseScriptTxt("   ", "empty.txt", "empty-hash");
        expect(result.bundle.chapters).toHaveLength(0);
        expect(result.bundle.warnings[0]).toContain("文件为空");
    });

    test("projects only selected public chapters, fragments, entries and images", () => {
        const fixture = parseScriptTxt(buildFixtureText(), FILE_NAME, HASH).bundle;
        const scope = emptyScriptScope();
        scope.chapters["ch-1"] = { mode: "full" };
        scope.chapters["ch-2"] = { mode: "fragment", startBlockId: fixture.chapters[1]!.blocks[0]!.id, endBlockId: fixture.chapters[1]!.blocks[1]!.id };
        scope.outlineEpisodes = ["ol-1"];
        scope.outlineNodes = [];
        scope.storyOutlinePublic = true;
        scope.planningPublic = false;
        scope.characters = ["char-" + "x"];
        scope.characterImages = scope.characters;
        scope.worldItems = [];
        const publicBundle = projectScriptPublicBundle(
            {
                ...fixture,
                characters: fixture.characters.map((item, index) => ({ ...item, id: index === 0 ? "char-x" : item.id, imageResourceId: index === 0 ? "img-char" : undefined })),
                worldItems: fixture.worldItems.map((item, index) => ({ ...item, id: index === 0 ? "world-x" : item.id, imageResourceId: index === 0 ? "img-world" : undefined })),
            },
            scope,
            (resourceId) => `/asset/${resourceId}`,
        );
        expect(publicBundle.bundle.chapters.map((item) => item.number)).toEqual([1, 2]);
        expect(publicBundle.bundle.chapters[1]!.shots).toHaveLength(0);
        expect(publicBundle.bundle.planning.scriptName).toBe("");
        expect(publicBundle.bundle.planning.outline).toContain("白屿");
        expect(publicBundle.bundle.characters).toHaveLength(1);
        expect(publicBundle.bundle.characters[0]!.imageUrl).toBe("/asset/img-char");
        expect(publicBundle.bundle.outlineEpisodes.map((item) => item.id)).toEqual(["ol-1"]);
        expect(publicBundle.bundle.outlineNodes).toHaveLength(0);
        expect(publicBundle.summary.chapters).toBe(2);
        expect(publicBundle.summary.fragments).toBe(1);
        expect(JSON.stringify(publicBundle)).not.toContain("第3集");
    });

    test("reimport preserves stable ids, images and valid scope while flagging changed content", () => {
        const previous = parseScriptTxt(buildFixtureText(), FILE_NAME, HASH).bundle;
        const scope = emptyScriptScope();
        scope.chapters["ch-1"] = { mode: "full" };
        scope.chapters["ch-2"] = { mode: "full" };
        scope.characters = [previous.characters[0]!.id];
        scope.characterImages = [previous.characters[0]!.id];
        const previousWithImage: ScriptBundle = {
            ...previous,
            characters: previous.characters.map((item, index) => (index === 0 ? { ...item, imageResourceId: "image-1" } : item)),
        };
        const nextText = buildFixtureText().replace("第2集正文：沙暴压过堡垒外墙", "第2集正文：新的沙暴压过堡垒外墙").replaceAll("### 第1集：炮灰的觉醒", "### 第1集：新的觉醒");
        const next = parseScriptTxt(nextText, FILE_NAME, "new-hash").bundle;
        const reconciled = reconcileScriptBundle(previousWithImage, next, scope);
        expect(reconciled.bundle.chapters[0]!.id).toBe("ch-1");
        expect(reconciled.bundle.chapters[0]!.needsReview).toBe(true);
        expect(reconciled.bundle.chapters[1]!.needsReview).toBe(true);
        expect(reconciled.bundle.characters[0]!.imageResourceId).toBe("image-1");
        expect(reconciled.scope.chapters["ch-1"]).toEqual({ mode: "full" });
        expect(reconciled.scope.chapters["ch-2"]).toBeUndefined();
        expect(reconciled.scope.characters).toEqual([previous.characters[0]!.id]);
        expect(reconciled.issues.some((item) => item.includes("片段") || item.includes("重新确认"))).toBe(true);
    });

    test("parses Arabic and Chinese episode numbers", () => {
        expect(parseScriptNumber("12")).toBe(12);
        expect(parseScriptNumber("二十")).toBe(20);
        expect(parseScriptNumber("一百零二")).toBe(102);
        expect(parseScriptNumber("abc")).toBe(0);
    });

    test("scope summary counts selections against the actual chapters", () => {
        const fixture = parseScriptTxt(buildFixtureText(), FILE_NAME, HASH).bundle;
        const scope = { ...EMPTY_SCRIPT_SCOPE, chapters: { "ch-1": { mode: "fragment" as const, startBlockId: fixture.chapters[0]!.blocks[0]!.id, endBlockId: fixture.chapters[0]!.blocks[0]!.id }, missing: { mode: "full" as const } } };
        const summary = scriptScopeSummary(fixture, scope);
        expect(summary.selectedChapters).toBe(1);
        expect(summary.selectedFragments).toBe(1);
        expect(summary.totalChapters).toBe(20);
    });
});
