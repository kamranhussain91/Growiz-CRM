import { loadingMarkup } from "@/public/growiz-loading.mjs"

export function GrowizLoading({ kind, standalone = false }: {
  kind?: "workspace" | "tab" | "dialog" | "thread" | "login"
  layout?: "spinner" | "cards" | "rows" | "board"
  standalone?: boolean
}) {
  const Wrapper = kind === "login" ? "span" : "div"
  return <Wrapper className={standalone ? "growiz-loading--standalone" : "growiz-loading-host"} dangerouslySetInnerHTML={{ __html: loadingMarkup(kind) }} />
}
