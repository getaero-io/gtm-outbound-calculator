import type { Metadata } from "next";
import Calculator from "./Calculator";

const calculatorUrl = "https://gtm-outbound-calculator.deepline.com/";
const title = "GTM Outbound Cost Calculator | Deepline";
const description =
  "Estimate what an outbound campaign will cost. Compare contact sourcing, enrichment, email inboxes and domains, with or without staffing costs.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: calculatorUrl },
  openGraph: { title, description, url: calculatorUrl, type: "website" },
};

export default function Home() {
  return <Calculator />;
}
