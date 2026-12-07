import { resolveCropPixels, type ImageCropRect } from "@/lib/canvas/image-operation-plan";
import { loadRasterImage } from "@/lib/image-raster";

const COVER_ASPECT = 2 / 3;
const MAX_COVER_WIDTH = 900;

function baseName(name: string) {
    return (name || "cover").replace(/\.[a-z0-9]+$/i, "") || "cover";
}

/** 按 2:3 竖版封面输出 JPEG；裁剪框来自 ImageCropDialog 的归一化坐标。 */
export async function cropMarketCover(sourceUrl: string, crop: ImageCropRect, originalName = "cover"): Promise<File> {
    const image = await loadRasterImage(sourceUrl);
    let canvas: HTMLCanvasElement | undefined;
    try {
        const source = resolveCropPixels({ width: image.naturalWidth, height: image.naturalHeight }, crop);
        const width = Math.max(1, Math.min(source.width, MAX_COVER_WIDTH));
        const height = Math.max(1, Math.round(width / COVER_ASPECT));
        canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("浏览器无法创建封面裁剪画布");
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = "high";
        context.drawImage(image, source.x, source.y, source.width, source.height, 0, 0, width, height);
        const blob = await new Promise<Blob>((resolve, reject) => {
            canvas!.toBlob((result) => (result && result.size > 0 ? resolve(result) : reject(new Error("封面导出失败，请重试"))), "image/jpeg", 0.9);
        });
        return new File([blob], `${baseName(originalName)}-cover.jpg`, { type: "image/jpeg" });
    } finally {
        image.src = "";
        if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
        }
    }
}
