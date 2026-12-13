/* NoiseMap Pune regional overview.
 * Proposed sites are planning records, not installed or measured stations.
 * Firestore regionalSites documents override the local planning registry.
 */
(function () {
  "use strict";
  const fallbackSites = [
    {id:"PN-MUNDHWA-01",name:"Mundhwa School Pilot",zone:"East Pune",areaType:"Educational / residential",priority:"Pilot anchor",status:"proposed",note:"Build from the existing iTeach school pilot; installation scope requires site approval."},
    {id:"PN-HADAPSAR-01",name:"Hadapsar",zone:"East Pune",areaType:"Industrial / transport",priority:"High",status:"proposed",note:"Coordinate with MPCB before selecting a point near existing monitoring infrastructure."},
    {id:"PN-SWARGATE-01",name:"Swargate",zone:"Central Pune",areaType:"Traffic / commercial",priority:"High",status:"proposed",note:"Candidate for transport-related monitoring; exact mounting point to be surveyed."},
    {id:"PN-KARVE-01",name:"Karve Road",zone:"West Pune",areaType:"Traffic / residential",priority:"High",status:"coordination",note:"MPCB network has previously reported monitoring here; verify current station status and explore data-sharing."},
    {id:"PN-SPPU-01",name:"Savitribai Phule Pune University",zone:"West Pune",areaType:"Educational / institutional",priority:"High",status:"coordination",note:"Existing monitoring has previously been reported; confirm current operations before adding hardware."},
    {id:"PN-KATRAJ-01",name:"Katraj",zone:"South Pune",areaType:"Traffic / residential",priority:"Medium",status:"coordination",note:"Katraj Dairy has previously appeared in monitoring-network references; verify exact site and operation."},
    {id:"PN-LAXMI-01",name:"Laxmi Road",zone:"Central Pune",areaType:"Commercial",priority:"Medium",status:"proposed",note:"Candidate for commercial-area monitoring; obtain permissions and a site survey."},
    {id:"PN-YERAWADA-01",name:"Yerawada",zone:"North-East Pune",areaType:"Mixed-use / traffic",priority:"Medium",status:"proposed",note:"Candidate for a mixed-use neighbourhood monitoring point."},
    {id:"PN-AUNDH-01",name:"Aundh",zone:"North-West Pune",areaType:"Residential / commercial",priority:"Medium",status:"proposed",note:"Candidate for residential and commercial pattern assessment."},
    {id:"PN-KHARADI-01",name:"Kharadi",zone:"East Pune",areaType:"Commercial / technology corridor",priority:"Medium",status:"proposed",note:"Candidate for mixed commercial and traffic activity assessment."}
  ];

  const byId = id => document.getElementById(id);
  const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  }[ch]));
  const statusLabel = status => ({
    proposed:"Proposed site",
    coordination:"Existing network check",
    active:"Installed station",
    paused:"Paused"
  }[String(status || "").toLowerCase()] || "Status to verify");

  function render(sites, sourceLabel) {
    const grid = byId("puneSiteGrid");
    const count = byId("puneSiteCount");
    const zones = byId("puneZoneCount");
    const source = byId("puneRegistrySource");
    if (!grid) return;
    const safeSites = Array.isArray(sites) ? sites : [];
    if (count) count.textContent = String(safeSites.length);
    if (zones) zones.textContent = String(new Set(safeSites.map(site => site.zone).filter(Boolean)).size);
    if (source) source.textContent = sourceLabel;
    grid.innerHTML = safeSites.map(site => {
      const status = String(site.status || "proposed").toLowerCase();
      return '<article class="pune-site-card">' +
        '<div class="pune-site-card-top"><span class="pune-site-zone">' + esc(site.zone || "Pune region") + '</span>' +
        '<span class="pune-site-status status-' + esc(status) + '">' + esc(statusLabel(status)) + '</span></div>' +
        '<h3>' + esc(site.name || site.id || "Unnamed site") + '</h3>' +
        '<p class="pune-site-type">' + esc(site.areaType || site.category || "Area type to assess") + '</p>' +
        '<p class="pune-site-note">' + esc(site.note || site.description || "Site details pending field verification.") + '</p>' +
        '<div class="pune-site-meta"><span>Site ID</span><code>' + esc(site.siteId || site.id || "Pending") + '</code></div>' +
        '<div class="pune-site-meta"><span>Priority</span><strong>' + esc(site.priority || "To assess") + '</strong></div>' +
      '</article>';
    }).join("");
    if (!safeSites.length) grid.innerHTML = '<p class="dashboard-empty-text">No regional sites have been registered yet.</p>';
  }

  function start() {
    if (!byId("puneSiteGrid")) return;
    render(fallbackSites, "Local planning registry · not yet synced to Firestore");
    if (!window.NoiseMap || !window.NoiseMap.configured ||
        typeof window.NoiseMap.subscribeRegionalSites !== "function") {
      const status = byId("puneRegistryStatus");
      if (status) status.textContent = "Showing proposed planning sites. Firebase regional registry is not connected.";
      return;
    }
    window.NoiseMap.subscribeRegionalSites(
      records => {
        const status = byId("puneRegistryStatus");
        if (records && records.length) {
          render(records, "Live Firestore regionalSites registry");
          if (status) status.textContent = "Regional site registry connected · " + records.length + " records.";
        } else {
          render(fallbackSites, "Local planning registry · Firestore collection is empty");
          if (status) status.textContent = "Firebase connected. Proposed sites are shown until approved site records are added to regionalSites.";
        }
      },
      error => {
        const status = byId("puneRegistryStatus");
        if (status) status.textContent = "Regional registry could not be loaded: " + (error && error.message ? error.message : "check Firestore rules.");
      }
    );
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
