import { Download, ExternalLink, Eye, Gamepad2, Loader2, ThumbsUp, User } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SmoothImage } from "@/components/ui/motion-primitives"
import { cn } from "@/lib/utils"

export interface ModCardMod {
  id: string
  title: string
  mod_number?: string
  game?: { id?: string; name?: string | null; game_number?: string } | null
  game_id?: string
  category?: { name?: string | null } | null
  author?: { username?: string | null; avatar_url?: string | null } | null
  media?: { thumbnail_url?: string | null } | null
  download_count?: number
  view_count?: number
  like_count?: number
  tags?: string[] | null
  source_info?: { source_type?: string | null; source_url?: string | null } | null
}

interface ModCardProps {
  mod: ModCardMod
  onDetail?: () => void
  onInstall?: () => void
  installing?: boolean
  className?: string
  style?: React.CSSProperties
}

function formatNumber(num?: number): string {
  if (num == null) return "-"
  if (num >= 10000) return `${(num / 10000).toFixed(1)}w`
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`
  return num.toLocaleString()
}

export function ModCard({ mod, onDetail, onInstall, installing, className, style }: ModCardProps) {
  const gameName = mod.game?.name || "未知游戏"
  const thumbnailUrl = mod.media?.thumbnail_url
  const categoryName = mod.category?.name
  const likeCount = mod.like_count || 0

  return (
    <article
      style={style}
      className={cn(
        "surface-card-interactive group flex h-full flex-col overflow-hidden rounded-2xl",
        className,
      )}
    >
      <button type="button" onClick={onDetail} className="relative block w-full cursor-pointer text-left">
        <div className="relative aspect-video overflow-hidden bg-surface-well">
          <SmoothImage
            src={thumbnailUrl || undefined}
            alt={mod.title}
            className="h-full w-full object-cover transition-transform duration-350 ease-(--ease-spring) group-hover:scale-[1.035]"
            fallback={
              <div className="absolute inset-0 flex items-center justify-center text-subtle">
                <Gamepad2 className="h-7 w-7 opacity-40" />
              </div>
            }
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/80 via-black/30 to-transparent p-2.5">
            <div className="tabular flex items-center gap-2.5 text-xs font-medium text-white/90">
              <span className="flex items-center gap-1 whitespace-nowrap">
                <Eye className="h-3.5 w-3.5 opacity-80" />
                {formatNumber(mod.view_count)}
              </span>
              <span className="flex items-center gap-1 whitespace-nowrap">
                <Download className="h-3.5 w-3.5 opacity-80" />
                {formatNumber(mod.download_count)}
              </span>
              {likeCount > 0 ? (
                <span className="flex items-center gap-1 whitespace-nowrap">
                  <ThumbsUp className="h-3.5 w-3.5 opacity-80" />
                  {formatNumber(likeCount)}
                </span>
              ) : null}
            </div>
            <span className="max-w-[8rem] shrink-0 truncate rounded-full border border-white/12 bg-black/65 px-2.5 py-0.5 text-[11px] font-medium text-white/90">
              {gameName}
            </span>
          </div>
        </div>
      </button>

      <div className="flex flex-1 flex-col p-4">
        <button type="button" onClick={onDetail} className="cursor-pointer text-left">
          <h3 className="mb-2 line-clamp-1 min-h-5 text-base font-semibold text-foreground transition-colors duration-150 group-hover:text-white">
            {mod.title}
          </h3>
        </button>

        <div className="mb-3.5 flex min-h-5 items-center gap-2">
          <div className="flex h-4.5 w-4.5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-secondary">
            {mod.author?.avatar_url ? (
              <SmoothImage src={mod.author.avatar_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <User className="h-3 w-3 text-muted-foreground" />
            )}
          </div>
          {mod.source_info?.source_type === "repost" ? (
            <span className="text-xs text-subtle">上传者</span>
          ) : null}
          <span className="truncate text-xs text-muted-foreground">{mod.author?.username || "匿名"}</span>
          {mod.source_info?.source_type === "repost" && mod.source_info?.source_url ? (
            <span
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                window.open(mod.source_info!.source_url!, "_blank", "noopener,noreferrer")
              }}
              className="ml-auto inline-flex cursor-pointer items-center gap-0.5 text-xs text-subtle transition-colors hover:text-brand"
              title="转载自外部站点"
            >
              <ExternalLink className="h-3 w-3" />
              转载
            </span>
          ) : null}
        </div>

        {onInstall ? (
          <div className="mb-3">
            <Button
              type="button"
              size="sm"
              onClick={(e) => {
                e.stopPropagation()
                onInstall()
              }}
              disabled={installing}
              className="w-full rounded-xl"
            >
              {installing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              一键安装
            </Button>
          </div>
        ) : null}

        <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
          <span className="inline-flex max-w-[8rem] items-center gap-1.5 truncate rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs text-muted-foreground">
            <Gamepad2 className="h-3 w-3 shrink-0" />
            <span className="truncate">{gameName}</span>
          </span>
          {categoryName ? (
            <span className="max-w-[7rem] shrink-0 truncate rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs text-muted-foreground">
              {categoryName}
            </span>
          ) : null}
        </div>
      </div>
    </article>
  )
}
