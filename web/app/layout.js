import "./globals.css";

export const metadata = {
  title: "tiktok-sc",
  description: "Performa toko dari laporan MCN dan TAP",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
