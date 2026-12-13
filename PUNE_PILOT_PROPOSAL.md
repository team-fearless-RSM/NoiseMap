# NoiseMap Pune — 90-Day Regional Pilot Proposal

**Submitted by:** Team Fearless · NRL Changemakers  
**Pilot geography:** Pune, Maharashtra  
**Proposed duration:** 90 days after permissions, funding and site readiness  
**Proposal status:** Draft for institutional discussion

## 1. Executive summary

NoiseMap Pune is a proposed community-supported urban noise observation and response platform. It will combine suitable calibrated sound-level monitoring instruments, low-cost educational sound-activity nodes, published official datasets and structured citizen concerns in one regional dashboard.

The platform is intended to complement—not replace—the statutory monitoring, complaint handling or enforcement responsibilities of the Maharashtra Pollution Control Board (MPCB), Pune Municipal Corporation (PMC), Pune Police and other competent authorities.

## 2. Pilot objectives

1. Establish a verified registry of candidate monitoring locations and responsible site contacts.
2. Demonstrate reliable time-stamped observations from a small number of approved sites.
3. Compare calibrated monitoring records with applicable ambient-noise standards and documented measurement methods.
4. Provide a public-facing regional view that clearly distinguishes official measurements, calibrated pilot measurements, prototype activity indicators and citizen-submitted concerns.
5. Test a traceable concern-to-response workflow with participating institutions.
6. Produce a 90-day evaluation report and recommendations for a larger deployment.

## 3. Proposed pilot scope

The initial planning registry contains candidate sites in Mundhwa, Hadapsar, Swargate, Karve Road, Savitribai Phule Pune University, Katraj, Laxmi Road, Yerawada, Aundh and Kharadi.

These are candidate locations only. Exact mounting points, permissions, jurisdiction, power, connectivity, safety and the status of any existing MPCB monitoring station must be verified before installation.

The pilot target is up to 10 assessed sites, with the final number of installed stations determined by permissions, budget and instrument availability.

## 4. Monitoring equipment and data classes

### A. Calibrated environmental monitoring stations

The pilot should use suitable Class 1 or Class 2 sound-level meters/instruments meeting the applicable IEC 61672 requirements for the intended measurement. The specification should include A-weighting, defined measurement periods, microphone/windscreen, calibration documentation, outdoor protection and a documented data interface.

### B. Community / educational activity nodes

Existing NodeMCU ESP8266 + LM393 K-037 devices may be used to test connectivity, device health and relative sound-activity patterns. Their raw ADC/comparator values are not calibrated dB(A), do not establish legal exceedances and must be labelled as prototype activity indicators.

### C. Official published datasets

Published MPCB/CPCB records may be imported with source organisation, report title, source URL, measurement location, measurement date, measurement period, unit and any caveat such as preliminary or festival-specific data. Published records must not be presented as live sensor readings.

## 5. Platform and data governance

The existing NoiseMap website and Firebase project will be extended rather than replaced. The regional platform will maintain separate records for:

- Regional sites and zone assignments.
- Device inventory and installation status.
- Calibrated measurement observations.
- Prototype activity observations.
- Official published datasets.
- Citizen concerns.
- Calibration and maintenance records.
- Institutional communications and action evidence.

Every observation must include provenance, timestamp, location, measurement type, unit and verification status. Public displays should exclude personal information. Access to identifiable concern details and institutional correspondence should be restricted to authorised project members and approved institutional users.

## 6. Citizen concern workflow

A voluntary submission may include locality, category, date/time, description and optional supporting evidence. NoiseMap will generate a reference number and record review status.

A NoiseMap submission is not automatically a statutory complaint. Where appropriate, the portal will direct residents to the competent official complaint channel. A concern will only be marked as communicated when a dated communication record exists; acknowledgement, response, action and resolution will each require separate supporting evidence.

## 7. Proposed roles

- **Team Fearless:** prototype development, dashboard maintenance, data documentation and pilot evaluation.
- **Participating schools/community institutions:** site participation, local coordination and educational engagement.
- **PMC:** guidance on municipal sites, local coordination and relevant public data, subject to approval.
- **MPCB:** technical guidance on monitoring methods, applicable standards and opportunities to access published/available monitoring data, subject to its decision.
- **Pune Police / other competent agencies:** guidance on relevant public complaint channels and jurisdiction, subject to agreement.
- **Technical supplier/partner:** instrument supply, installation, calibration, maintenance and technical support.

This proposal does not imply that any of these institutions has agreed to participate.

## 8. 90-day work plan

| Period | Work |
|---|---|
| Days 1–15 | Confirm scope, site contacts, permissions, existing network status, technical protocol and procurement requirements |
| Days 16–30 | Configure regional registry, dashboard, data provenance, access controls and reporting workflow |
| Days 31–45 | Procure/borrow instruments, document calibration, prepare gateways, test power/connectivity and approve installations |
| Days 46–60 | Install at approved sites, validate timestamps and data completeness, compare with reference measurements |
| Days 61–75 | Review trends, equipment uptime, data quality, citizen workflow and institutional feedback |
| Days 76–90 | Prepare pilot evaluation report, public demonstration and scale-up recommendation |

## 9. Evaluation indicators

The pilot evaluation will report:

- Number of candidate sites assessed and approved.
- Number and type of stations actually installed.
- Data availability and uptime per station.
- Percentage of records with complete timestamps, location, unit and provenance.
- Calibration status and maintenance events.
- Measurement completeness and comparison methodology.
- Number of citizen concerns received, reviewed and referred.
- Communications sent, acknowledgements and responses documented.
- Reported actions and independently supported resolution evidence.
- Operational costs, connectivity reliability and lessons learned.

Targets will be finalised after site and instrument selection. No target will be reported as an achieved result before evidence is collected.

## 10. Budget framework

The detailed bill of quantities will be prepared after instrument quotations and site surveys. Budget heads include:

1. Sound-level instruments and outdoor microphones.
2. Gateways, modems, antennas and connectivity.
3. Enclosures, mounting, power and surge protection.
4. Installation, site preparation and safety.
5. Initial and periodic calibration.
6. Hosting, mapping, data backup and security.
7. Field inspections, repairs and annual maintenance.
8. Project coordination, reporting and training.

Three cost scenarios should be presented: starter reference-instrument pilot, 10-site mixed deployment, and regional expansion. Vendor quotations and taxes should be shown separately.

## 11. Requests for institutional coordination

Team Fearless requests an exploratory meeting and, subject to institutional approval:

1. A designated technical/administrative point of contact.
2. Guidance on suitable monitoring protocols and site requirements.
3. Confirmation of existing monitoring locations and whether data sharing is possible.
4. Advice on suitable public sites and permission procedures.
5. Review of the pilot data fields, privacy safeguards and reporting format.
6. Feedback on the proposed 90-day evaluation approach.

## 12. Limitations and safeguards

NoiseMap will not claim statutory compliance, violation, source identification or enforcement authority based on prototype ADC readings or unverified citizen reports. Calibrated measurements will be clearly distinguished from official datasets and prototype activity records. Installation will proceed only after required permissions, safety checks, calibration arrangements and data governance approvals are in place.

## 13. Expected deliverables

- Pune regional site registry and dashboard.
- Equipment and calibration register.
- Documented pilot observations with provenance.
- Citizen concern and communication workflow.
- Periodic monitoring summaries.
- 90-day pilot evaluation and scale-up recommendation.

**Contact:** Team Fearless · NRL Changemakers  
**Project:** NoiseMap  
**Website:** https://team-fearless-rsm.github.io/NoiseMap/
