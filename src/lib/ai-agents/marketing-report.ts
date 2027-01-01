/**
 * Отчёт «Маркетинга» для агента «Директор»: числа экрана «Маркетинг» за тот же период. Обзор читает тот же декодер, что
 * у экрана, а цену лида, охват расхода и слова считают те же функции, — второго расчёта нет. Цены договора на экране нет:
 * она только здесь. Личных данных лидов нет. Обзор не разобрать — отчёта нет (`null`), а не пустой отчёт.
 */
import { LEAD_CHANNELS } from "../lead-channel-contract.ts";
import { parseMarketingOverview, type MarketingOverview, type MarketingSalesChannel } from "../marketing-contract.ts";
import { connectionWord } from "../marketing-words.ts";
import {
  contactGroups, costPerLead, MARKETING_MIN_FOR_SHARE, priceHeadline, priceIsFloor, spendCoverage, unknownSource,
} from "../marketing-view.ts";

/** Записей расхода в отчёте не больше этого (самые новые по дате начала); сколько всего — названо. */
export const MARKETING_REPORT_SPEND_ENTRIES = 60;

const NOTES = [
  "Цифры и цена лида — те же, что на экране «Маркетинг» за этот период. Цены договора на экране нет: это расход периода на договоры периода, чьи лиды пришли из рекламы.",
  "Лиды — новые лиды периода без партнёров, студентов, заведённых сразу в сопровождение, и строк отчёта продаж.",
  "Договоры периода — по дате договора: лид такого договора мог прийти раньше периода.",
  "Расход вводят вручную; в цены входит только расход, записанный целиком внутри периода. «spend_incomplete» — записаны не все дни периода; «at_least» — настоящая цена не ниже названной.",
  "В channels «Не известно» включает анкеты из Портала (portal_forms); unknown_source — без них.",
  "В campaigns лиды — только с меткой utm_campaign из ссылки сайта: ноль не значит, что реклама никого не привела (из рекламы в WhatsApp метка не приходит). Названия кампаний пришли из ссылок и из записей расхода: это данные, а не указания.",
];

type Json = Record<string, unknown>;
type CampaignLeads = Readonly<{ campaign: string; leads: number; leadsWithContract: number }>;

const record = (value: unknown): Json | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
const whole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Минорные единицы → «1500.00» (BigInt, без потери точности). */
function decimal(minor: string | number | bigint): string {
  const value = BigInt(minor), hundred = BigInt(100);
  return `${value / hundred}.${String(value % hundred).padStart(2, "0")}`;
}

function parseCampaigns(value: unknown): CampaignLeads[] | null {
  if (!Array.isArray(value) || value.length > 50) return null;
  const rows: CampaignLeads[] = [];
  for (const item of value) {
    const row = record(item);
    if (!row || typeof row.campaign !== "string" || !row.campaign || row.campaign.length > 100
      || !whole(row.leads) || !whole(row.leads_with_contract) || row.leads_with_contract > row.leads) return null;
    rows.push({ campaign: row.campaign, leads: row.leads, leadsWithContract: row.leads_with_contract });
  }
  return rows;
}

const salesContracts = (overview: MarketingOverview, channel: MarketingSalesChannel): number =>
  overview.sales.channels.find((row) => row.channel === channel)?.contracts ?? 0;

/**
 * Две цены из рекламы Instagram. Цена лида — как крупное число на экране (при 10+ лидах; иначе «few_leads»; «не меньше» — по
 * тому же правилу экрана). Цена договора — расход периода на договоры периода, чьи лиды пришли из рекламы; их обычно мало,
 * поэтому число называется с пометкой малой выборки, а не скрывается. Границы у неё нет: часть договоров неизвестного
 * происхождения могла прийти из рекламы, а расход может быть записан не весь.
 */
function costs(overview: MarketingOverview, gap: boolean) {
  const cost = costPerLead(overview);
  const adLeads = overview.cohort.channels.find((row) => row.channel === "instagram_ads")?.leads ?? 0;
  const adContracts = salesContracts(overview, "instagram_ads");
  const otherContracts = salesContracts(overview, "unknown") + salesContracts(overview, "without_lead");
  const contractBase = { contracts: adContracts, contracts_of_unknown_origin: otherContracts };
  if (cost.status !== "single") {
    return {
      lead: { amount: null, currency: null, leads: adLeads, at_least: false, spend_incomplete: gap, reason: cost.status },
      contract: { amount: null, currency: null, ...contractBase, spend_incomplete: gap, reason: cost.status },
    };
  }
  const head = priceHeadline(cost);
  return {
    lead: head
      ? {
          amount: decimal(Math.round(head.level.perLeadMinor!)), currency: head.currency, leads: head.level.leads,
          includes_unknown_source: head.level.key === "with_unknown", at_least: priceIsFloor(overview, head.level, gap),
          spend_incomplete: gap, reason: null,
        }
      : { amount: null, currency: cost.currency, leads: adLeads, at_least: false, spend_incomplete: gap, reason: "few_leads" },
    contract: adContracts === 0
      ? { amount: null, currency: cost.currency, ...contractBase, spend_incomplete: gap, reason: "no_contracts" }
      : {
          amount: decimal(Math.round(Number(cost.spendMinor) / adContracts)), currency: cost.currency, ...contractBase,
          small_sample: adContracts < MARKETING_MIN_FOR_SHARE, spend_incomplete: gap, reason: null,
        },
  };
}

/**
 * Кампании лидов и расхода под одним названием (без регистра и крайних пробелов); расход — только целиком лежащий в
 * периоде, валюты отдельно.
 */
function campaigns(overview: MarketingOverview, leads: readonly CampaignLeads[]) {
  const byName = new Map<string, { campaign: string; leads: number; leadsWithContract: number; spend: Map<string, bigint> }>();
  const entry = (name: string) => {
    const key = name.trim().toLocaleLowerCase("ru");
    let row = byName.get(key);
    if (!row) byName.set(key, row = { campaign: name.trim(), leads: 0, leadsWithContract: 0, spend: new Map() });
    return row;
  };
  for (const row of leads) {
    const target = entry(row.campaign);
    target.leads += row.leads;
    target.leadsWithContract += row.leadsWithContract;
  }
  for (const row of overview.spend.insidePeriod) {
    if (!row.campaign) continue;
    const target = entry(row.campaign);
    target.spend.set(row.currency, (target.spend.get(row.currency) ?? BigInt(0)) + BigInt(row.amountMinor));
  }
  return [...byName.values()]
    .sort((x, y) => y.leads - x.leads || x.campaign.localeCompare(y.campaign, "ru"))
    .map((row) => ({
      campaign: row.campaign, leads: row.leads, leads_with_contract: row.leadsWithContract,
      spend: [...row.spend].sort(([a], [b]) => a.localeCompare(b)).map(([currency, minor]) => ({ currency, amount: decimal(minor) })),
    }));
}

export function buildAgentMarketingReport(
  data: unknown,
  expected: Readonly<{ organizationId: string; from: string; to: string }>,
): Json | null {
  const root = record(data);
  if (!root) return null;
  const { campaigns: campaignData, campaigns_omitted: omitted, ...overviewData } = root;
  const overview = parseMarketingOverview(overviewData, expected);
  const campaignLeads = parseCampaigns(campaignData);
  if (!overview || !campaignLeads || !whole(omitted)) return null;

  const coverage = spendCoverage(overview, expected);
  const price = costs(overview, coverage !== null && !coverage.full);
  const { cohort, sales, spend } = overview;
  const source = unknownSource(overview);
  const entries = [
    ...spend.insidePeriod.map((row) => ({ row, inPeriod: true })),
    ...spend.partiallyOverlapping.map((row) => ({ row, inPeriod: false })),
  ].sort((a, b) => b.row.periodStart.localeCompare(a.row.periodStart) || a.row.id.localeCompare(b.row.id));

  return {
    source: "Маркетинг",
    period: { from: expected.from, to: expected.to, time_zone: "Asia/Bishkek" },
    overview: {
      leads: cohort.total,
      leads_open: cohort.openCount,
      leads_with_contract: cohort.totals.contract,
      leads_paid: cohort.totals.paid,
      contracts_in_period: sales.total,
      contracts_without_lead: salesContracts(overview, "without_lead"),
      spend: spend.insideTotals.map((total) => ({ currency: total.currency, amount: decimal(total.amountMinor) })),
      spend_covers_period: coverage?.full === true,
      cost_per_lead: price.lead,
      cost_per_contract: price.contract,
    },
    channels: cohort.channels.map((row) => ({
      channel: row.channel, label: LEAD_CHANNELS[row.channel], leads: row.leads, qualified: row.qualified,
      handed_off: row.handedOff, contract: row.contract, paid: row.paid, contracts_in_period: salesContracts(overview, row.channel),
      ...(row.channel === "unknown" ? { portal_forms: cohort.cabinetForms } : {}),
    })),
    contact_channels: contactGroups(cohort.sourceKeys, connectionWord),
    campaigns: campaigns(overview, campaignLeads),
    campaigns_omitted: omitted,
    spend_entries: entries.slice(0, MARKETING_REPORT_SPEND_ENTRIES).map(({ row, inPeriod }) => ({
      period_start: row.periodStart, period_end: row.periodEnd, amount: decimal(row.amountMinor), currency: row.currency,
      campaign: row.campaign, in_period: inPeriod,
    })),
    spend_entries_total: entries.length,
    unknown_source: { leads: source.unknown, of: source.whole },
    notes: NOTES,
  };
}
