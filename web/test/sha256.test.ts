import { expect, test } from "bun:test";
import { sha256Hex } from "@/lib/sha256";

// "abc" 的标准 SHA-256 摘要，用于确认两条实现路径输出一致。
const ABC_DIGEST = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

test("sha256Hex uses the standard digest when Web Crypto is available", async () => {
    expect(await sha256Hex("abc")).toBe(ABC_DIGEST);
});

test("sha256Hex still hashes on HTTP origins without crypto.subtle", async () => {
    const original = globalThis.crypto;
    Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues: original.getRandomValues.bind(original) } });
    try {
        expect(await sha256Hex("abc")).toBe(ABC_DIGEST);
        expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(ABC_DIGEST);
    } finally {
        Object.defineProperty(globalThis, "crypto", { configurable: true, value: original });
    }
});
