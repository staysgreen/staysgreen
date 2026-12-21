import "@staysgreen/status-page-themes/themes.css";
import "./globals.css";

export const metadata = {
  title: "Status",
  description: "Service status page",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
