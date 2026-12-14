import { Page, Section } from "./ui";

export const dynamic = "force-dynamic";

export default function Home() {
  return (
    <Page title="Anchorline pilot" subtitle="A news-driven trading pilot on an Alpaca paper account. AI reads the news; code decides and places orders.">
      <Section title="Dashboards">
        <ul style={{ fontSize: 16, margin: 0, paddingLeft: 20 }}>
          <li><a href="/karthik">Karthik</a>: everything (holdings, trades with reasons and news links, rules, emails, learning, running cost, system health)</li>
          <li><a href="/family">Family</a>: one simple view of how the money is doing</li>
          <li><a href="/anand">Mr Anand</a>: one-page summary</li>
        </ul>
      </Section>
    </Page>
  );
}
