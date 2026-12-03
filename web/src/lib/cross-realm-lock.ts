/**
 * Web Locks 只在安全上下文（HTTPS 或 localhost）可用；用 http:// 直接访问自建
 * 部署时 navigator.locks 为 undefined。此时无法提供跨页面互斥，降级为单页互斥
 * 并提示一次，否则生成结果会在落库前全部失败。HTTPS 下仍按原规则硬失败。
 */
export function shouldEnforceCrossRealmLock(requireCrossRealmLock: boolean | undefined): boolean {
    if (!requireCrossRealmLock) return false;
    if (typeof window === "undefined" || typeof document === "undefined") return false;
    if (window.isSecureContext === false) {
        warnInsecureCrossRealmFallbackOnce();
        return false;
    }
    return true;
}

let insecureCrossRealmFallbackWarned = false;

function warnInsecureCrossRealmFallbackOnce() {
    if (insecureCrossRealmFallbackWarned) return;
    insecureCrossRealmFallbackWarned = true;
    console.warn("当前页面不是安全上下文（HTTPS/localhost）：跨页面生成互斥已降级为单页互斥，多标签同时生成可能重复处理结果。建议通过 HTTPS 或 localhost 隧道访问。");
}
