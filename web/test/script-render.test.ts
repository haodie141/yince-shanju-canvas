import { describe, expect, test } from "bun:test";

import { normalizeScriptMarkdown, splitScriptShots } from "../src/lib/marketplace/script-render";

const SHOT_TEXT = [
    "【分镜01】",
    "##角色## 白屿、苏曼",
    "##空间## 外景 农机厂侧面污水坑 - 日",
    "##道具## 无",
    "##机位与镜头## 近景为主，镜内 2 个镜头",
    "##人物站位## 白屿脸朝下倒在污水中，嘴唇紧闭",
    "##镜头画面描述## 水面映出白屿苍白脸",
    "▲AI生成画面提示：污水边，年轻男子白屿浑身泥泞。",
    "♬声音：沉重的喘息声，铁链拖地的响声。",
    "##动作与表情细节##",
    "△0-6秒（近景，缓推至脸部）：白屿艰难地撑起上半身。",
    "△6-7秒（近景）：白屿感受寒意。",
    "【分镜02】",
    "##角色## 白屿",
    "▲AI生成画面提示：旧农机修理厂门口。",
].join("\n");

describe("script render", () => {
    test("splits shots and removes control symbols from fields", () => {
        const blocks = splitScriptShots(SHOT_TEXT);
        expect(blocks).toHaveLength(2);
        const first = blocks[0];
        if (first.kind !== "shot") throw new Error("expected shot");
        expect(first.index).toBe("01");
        expect(first.time).toBe("0–6秒");
        expect(first.direction).toBe("近景，缓推至脸部");
        expect(first.fields.find((field) => field.label === "角色")?.chips).toEqual(["白屿", "苏曼"]);
        expect(first.fields.find((field) => field.label === "空间")?.value).toContain("污水坑");
        expect(first.fields.find((field) => field.label === "机位")?.value).toContain("近景");
        expect(first.prompt).toContain("白屿浑身泥泞");
        expect(first.sound).toContain("喘息声");
        expect(first.times).toHaveLength(2);
        expect(first.times[0]?.description).toContain("撑起上半身");
        expect(first.times[1]?.time).toBe("6–7秒");
        const second = blocks[1];
        if (second.kind !== "shot") throw new Error("expected shot");
        expect(second.index).toBe("02");
        expect(second.prompt).toContain("旧农机修理厂");
    });

    test("keeps narrative text and normalizes markdown labels", () => {
        const blocks = splitScriptShots("雨夜。\n第1集正文开始。\n▲画面提示：冷光\n♬声音：雨声\n△0-4秒：推门\n【分镜03】\n##角色## 老周");
        expect(blocks[0]).toEqual({ kind: "narrative", text: "雨夜。\n第1集正文开始。\n▲画面提示：冷光\n♬声音：雨声\n△0-4秒：推门" });
        expect(blocks[1].kind).toBe("shot");
        const markdown = normalizeScriptMarkdown("##角色## 白屿\n▲画面提示：冷光\n♬声音：雨声\n△0-4秒：推门\n## 标题\n- 项目");
        expect(markdown).toContain("**角色：** 白屿");
        expect(markdown).toContain("**画面提示：** 冷光");
        expect(markdown).toContain("**声音：** 雨声");
        expect(markdown).toContain("**时间：** 0–4秒 推门");
        expect(markdown).toContain("## 标题");
        expect(markdown).toContain("- 项目");
        expect(markdown).not.toContain("▲");
        expect(markdown).not.toContain("♬");
    });
});
