# Part C report work checklist

Nothing is ticked yet. Tick an item only when its work is done and checked.

## PART C1: reporting foundations

### Report-period module
- [x] Business time zone
- [x] Fiscal year start
- [x] Date presets: today
- [x] Date presets: yesterday
- [x] Date presets: this week
- [ ] Date presets: this month
- [ ] Date presets: last month
- [ ] Date presets: this quarter
- [ ] Date presets: fiscal year to date
- [ ] Date presets: custom
- [ ] Compare with previous period
- [ ] Test: 23:50 local sales
- [ ] Test: month boundary
- [ ] Test: year boundary
- [ ] Test: daylight-saving zones
- [ ] Test: 0-decimal currency
- [ ] Test: 2-decimal currency
- [ ] Test: 3-decimal currency

### Report framework
- [ ] One typed definition per report (filters, columns, totals, permission)
- [ ] One runner
- [ ] One Excel exporter
- [ ] One PDF exporter
- [ ] Excel and PDF exports use the same data as the screen

### Reports
- [ ] Sales summary report
- [ ] Receivables ageing report

### Reconciliation tests that fail the build
- [ ] Sales report equals invoices minus credit notes
- [ ] Ageing total equals receivable 1100
- [ ] Export equals screen

## PART C2: remaining reports and dashboard

- [ ] Profit and loss report: accrual
- [ ] Profit and loss report: cost of goods where cost exists
- [ ] Profit and loss report: expenses by category
- [ ] Profit and loss report: say plainly when cost is missing
- [ ] Expense summary report
- [ ] Tax summary report
- [ ] Account balances overview report
- [ ] Dashboard built from the same report functions
- [ ] Reconciliation tests as specified before

## PART C3: quality

- [ ] Performance on 10,000 invoices
- [ ] Performance on 50,000 ledger rows
- [ ] Performance on 20,000 expenses
- [ ] Query plans and timings
- [ ] Streamed exports
- [ ] PDF page numbers
- [ ] Brand header and footer
- [ ] Render check for clipped text
- [ ] Job-status endpoint
- [ ] Staging runbook section for scheduled jobs
- [ ] Attachment size limits
- [ ] Virus-scan hook note
- [ ] Screenshots reviewed
