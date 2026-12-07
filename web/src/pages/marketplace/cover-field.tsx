import { App, Button } from "antd";
import { AlertTriangle, Crop, ImagePlus, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { ImageCropDialog, type ImageCropRect } from "@/components/image-crop-dialog";
import { cropMarketCover } from "@/lib/marketplace/cover-crop";
import { resourceFileUrl, uploadResourceFile } from "@/services/api/resources";

const MAX_SOURCE_BYTES = 20 << 20;

export function CoverField({ coverId, onChange, disabled = false }: { coverId?: string; onChange: (resourceId: string) => void; disabled?: boolean }) {
    const { message } = App.useApp();
    const inputRef = useRef<HTMLInputElement>(null);
    const [cropSource, setCropSource] = useState<{ url: string; name: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [retry, setRetry] = useState<{ url: string; name: string; crop: ImageCropRect } | null>(null);

    const chooseFile = (file: File | undefined) => {
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            message.error("封面必须是图片文件");
            return;
        }
        if (file.size > MAX_SOURCE_BYTES) {
            message.error("封面原图不能超过 20MB，请先压缩后再上传");
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === "string") {
                setRetry(null);
                setError("");
                setCropSource({ url: reader.result, name: file.name });
            }
        };
        reader.onerror = () => message.error("无法读取封面图片，请重试");
        reader.readAsDataURL(file);
        if (inputRef.current) inputRef.current.value = "";
    };

    const applyCrop = async (source: { url: string; name: string }, crop: ImageCropRect) => {
        setBusy(true);
        setError("");
        try {
            const file = await cropMarketCover(source.url, crop, source.name);
            const resource = await uploadResourceFile(file, "image", { fileName: file.name });
            onChange(resource.id);
            setCropSource(null);
            setRetry(null);
            message.success("封面已裁剪并上传");
        } catch (uploadError) {
            const reason = uploadError instanceof Error ? uploadError.message : "封面上传失败";
            setError(reason);
            setRetry({ ...source, crop });
            setCropSource(null);
            message.error(`封面未更新：${reason}，原封面继续有效`);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="market-cover-field">
            <div className="market-cover-field-preview">
                {coverId ? (
                    <img src={resourceFileUrl(coverId)} alt="作品封面预览" />
                ) : (
                    <div className="market-cover-field-empty">
                        <ImagePlus className="size-5" aria-hidden />
                        <span>2:3 竖版封面</span>
                    </div>
                )}
            </div>
            <div className="market-cover-field-actions">
                <Button size="small" icon={<Upload className="size-3.5" />} disabled={disabled || busy} onClick={() => inputRef.current?.click()}>
                    {coverId ? "替换封面" : "上传封面"}
                </Button>
                {coverId ? (
                    <Button
                        size="small"
                        icon={<Crop className="size-3.5" />}
                        disabled={disabled || busy}
                        onClick={() => {
                            setError("");
                            setRetry(null);
                            setCropSource({ url: resourceFileUrl(coverId), name: "cover" });
                        }}
                    >
                        裁剪封面
                    </Button>
                ) : null}
                {coverId ? (
                    <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} disabled={disabled || busy} onClick={() => onChange("")}>
                        移除
                    </Button>
                ) : null}
            </div>
            <span className="market-field-hint">上传后可拖拽裁剪框重新框选展示区域，输出 2:3 竖版封面。</span>
            {error ? (
                <div className="market-cover-field-error" role="alert">
                    <AlertTriangle className="size-3.5" aria-hidden />
                    <span>{error}</span>
                    {retry ? (
                        <Button size="small" loading={busy} onClick={() => void applyCrop({ url: retry.url, name: retry.name }, retry.crop)}>
                            重试上传
                        </Button>
                    ) : null}
                </div>
            ) : null}
            <input ref={inputRef} type="file" accept="image/*" hidden onChange={(event) => chooseFile(event.target.files?.[0])} />
            <ImageCropDialog
                open={Boolean(cropSource)}
                dataUrl={cropSource?.url || ""}
                fixedAspect={2 / 3}
                title="裁剪封面（2:3 竖版）"
                confirmLoading={busy}
                onClose={() => {
                    if (!busy) setCropSource(null);
                }}
                onConfirm={(crop) => {
                    if (cropSource) void applyCrop(cropSource, crop);
                }}
            />
        </div>
    );
}
