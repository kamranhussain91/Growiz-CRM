"use client"

import { useEffect, useState } from "react"
import styles from "./productivity.module.css"

type ToastMessage = { id: number; message: string }
let nextToastId = 0

export function showToast(message: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("growiz:toast", { detail: message }))
}

export function ToastViewport() {
  const [toasts, setToasts] = useState<ToastMessage[]>([])

  useEffect(() => {
    const timers = new Map<number, number>()
    const onToast = (event: Event) => {
      const message = (event as CustomEvent<string>).detail
      if (!message) return
      const id = ++nextToastId
      setToasts((current) => [...current.slice(-2), { id, message }])
      timers.set(id, window.setTimeout(() => {
        setToasts((current) => current.filter((toast) => toast.id !== id))
        timers.delete(id)
      }, 4200))
    }
    window.addEventListener("growiz:toast", onToast)
    return () => {
      window.removeEventListener("growiz:toast", onToast)
      timers.forEach((timer) => window.clearTimeout(timer))
    }
  }, [])

  return <div className={styles.toastViewport} aria-live="polite" aria-relevant="additions text">
    {toasts.map((toast) => <div className={styles.toast} key={toast.id} role="status"><span>{toast.message}</span><button type="button" aria-label="Dismiss notification" onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))}>Dismiss</button></div>)}
  </div>
}
