"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function Home() {
  const router = useRouter();
  useEffect(() => { router.replace("/shops"); }, [router]);
  return <main className="wrap"><p className="muted">Memuat...</p></main>;
}
