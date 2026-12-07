import { Skeleton } from "antd";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Link, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";

import { WorkspacePage } from "@/components/layout/workspace-page";
import { getMarketplaceListing } from "@/services/api/marketplace";
import { MarketScriptReader } from "./script-reader";
import "./marketplace.css";

export default function MarketplaceReaderPage() {
    const { id = "" } = useParams();
    const query = useQuery({ queryKey: ["marketplace-reader", id], queryFn: () => getMarketplaceListing(id), enabled: Boolean(id) });
    const item = query.data?.item;
    return (
        <WorkspacePage className="market-shell">
            <div className="market-reader-page-head">
                <Link to="/marketplace" className="market-back-link">
                    <ArrowLeft className="size-4" aria-hidden /> 返回交易市场
                </Link>
                {item ? (
                    <Link to={`/marketplace?tab=${item.kind === "drama" ? "dramas" : "scripts"}&open=${encodeURIComponent(item.id)}`} className="market-reader-back-detail">
                        返回作品详情
                        <ArrowRight className="size-3.5" aria-hidden />
                    </Link>
                ) : null}
            </div>
            {query.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : null}
            {query.error ? (
                <div className="market-empty">
                    <strong>无法打开阅读页</strong>
                    <span className="text-xs">作品可能已下架，或你没有查看权限。</span>
                </div>
            ) : null}
            {item ? (
                <MarketScriptReader
                    data={{
                        id: item.id,
                        kind: item.kind,
                        title: item.title,
                        summary: item.summary,
                        coverUrl: item.coverUrl,
                        sellerName: item.sellerName,
                        version: item.scriptReadingVersion || item.version,
                        priceMicrocredits: item.priceMicrocredits,
                        licenseTerms: item.licenseTerms,
                        dramaMeta: item.dramaMeta,
                        scriptBundle: item.scriptBundle,
                        sampleText: item.sampleText,
                        scriptContent: item.scriptContent,
                        outlineContent: item.outlineContent,
                        charactersContent: item.charactersContent,
                        worldContent: item.worldContent,
                    }}
                />
            ) : null}
        </WorkspacePage>
    );
}
