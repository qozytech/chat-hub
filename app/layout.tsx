import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = { title: "CHATTORA | by BIBATECH", description: "CHATTORA by BIBATECH — connect, chat and belong. Private conversations, voice notes and real-time messaging." };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en"><body>{children}</body></html>; }
