import { useCallback, useEffect, useState } from "react"
import { api } from "@/lib/api"
import { useLiveSnapshot } from "@/hooks/use-live-snapshot"
import { TooltipProvider } from "@/components/ui/tooltip"
import { LoginScreen } from "@/components/login-screen"
import { Header } from "@/components/dashboard/header"
import { Dashboard } from "@/components/dashboard/dashboard"

type Session = "checking" | "signed-in" | "signed-out"

function SignedIn({ onSignedOut }: { onSignedOut: () => void }) {
  const { snapshot, logs, connection } = useLiveSnapshot(onSignedOut)
  const logout = async () => {
    await api.logout().catch(() => undefined)
    onSignedOut()
  }
  return (
    <div className="min-h-svh">
      <Header snapshot={snapshot} connection={connection} onLogout={logout} />
      <main className="mx-auto max-w-7xl px-4 py-6">
        <Dashboard snapshot={snapshot} logs={logs} />
      </main>
    </div>
  )
}

export default function App() {
  const [session, setSession] = useState<Session>("checking")
  const signedOut = useCallback(() => setSession("signed-out"), [])

  useEffect(() => {
    api.session()
      .then(s => setSession(s.authenticated ? "signed-in" : "signed-out"))
      .catch(() => setSession("signed-out"))
  }, [])

  return (
    <TooltipProvider>
      {session === "signed-in" && <SignedIn onSignedOut={signedOut} />}
      {session === "signed-out" && <LoginScreen onSuccess={() => setSession("signed-in")} />}
    </TooltipProvider>
  )
}
