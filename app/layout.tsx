export const metadata = { title: "Anchorline pilot", description: "News-driven paper-trading pilot" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: 16, background: "#fafaf7", color: "#1d1d1b" }}>{children}</body>
    </html>
  );
}
