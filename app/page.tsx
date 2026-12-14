import { isPreviewDemo } from "@/lib/growiz/runtime"
import { CrmShell } from "./crm-shell"

export default function Page() {
  return <><link rel="modulepreload" href="/ui.mjs?v=crm-workspace-v15" /><CrmShell demoMode={isPreviewDemo} /></>
}
