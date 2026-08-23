import type { Metadata } from "next";
import "./globals.css";

const siteUrl = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: siteUrl,
  title: {
    default: "Note2MIDI — Sheet music to MIDI, locally",
    template: "%s · Note2MIDI",
  },
  description:
    "A free, local-first sheet music scanner with an editable piano roll and optional AI-assisted corrections.",
  applicationName: "Note2MIDI",
  keywords: ["sheet music to MIDI", "optical music recognition", "OMR", "MusicXML", "Audiveris"],
  openGraph: {
    type: "website",
    title: "Note2MIDI — Sheet music to MIDI, locally",
    description: "Local Audiveris recognition, an editable piano roll, validated MIDI export, and optional AI review.",
    images: [{ url: "/og.png", width: 1731, height: 909, alt: "Note2MIDI local-first sheet music to MIDI converter" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Note2MIDI — Sheet music to MIDI, locally",
    description: "Free local OMR with optional AI-assisted correction.",
    images: ["/og.png"],
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
