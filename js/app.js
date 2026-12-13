// NoiseMap UI and Firebase email/password authentication.
// The overview contains no hardcoded sample records or readings.
(function () {
  const authScreen = document.getElementById("authScreen");
  const appShell = document.getElementById("appShell");
  const loginForm = document.getElementById("loginForm");
  const loginButton = document.getElementById("loginButton");
  const authMessage = document.getElementById("authMessage");
  const signOutButton = document.getElementById("signOutButton");
  const signedInEmail = document.getElementById("signedInEmail");
  const visitorStatCard = document.getElementById("visitorStatCard");
  const visitorCount = document.getElementById("visitorCount");
  const visitorCountStatus = document.getElementById("visitorCountStatus");
  const visitorAnalytics = document.getElementById("visitorAnalytics");
  let visitorCountUnsubscribe = null;
  let visitorAnalyticsUnsubscribe = null;

  const teamSignInButton = document.getElementById("teamSignInButton");
  const publicViewButton = document.getElementById("publicViewButton");
  const locationList = document.getElementById("firestoreLocationList");
  const locationEmpty = document.getElementById("locationEmpty");
  const locationStatus = document.getElementById("locationStatus");
  const locationForm = document.getElementById("locationForm");
  const locationFormMessage = document.getElementById("locationFormMessage");
  const locationSubmit = document.getElementById("locationSubmit");
  const alertList = document.getElementById("staffroomAlertList");
  const alertsEmpty = document.getElementById("alertsEmpty");
  const alertStatusLine = document.getElementById("alertConnectionStatus");
  let cachedLocations = [];
  const locationHistoryRanges = Object.create(null);
  let alertUnsubscribe = null;
  let currentUser = null;
  let canEditAlerts = false;
  let canEditLocations = false;
  let canManageRecords = false;
  let cachedDevices = [];
  let cachedObservations = [];
  let cachedActions = [];
  let deviceUnsubscribe = null;
  let observationUnsubscribe = null;
  let actionUnsubscribe = null;
  let cachedAlerts = [];
  let locationUnsubscribe = null;
  // Allow brief Wi-Fi/network delays before marking a device offline.
  const NM_HEARTBEAT_TIMEOUT_MS = 60000;
  let observationsConnectionReady = false;

  const audioMonitorStatus = document.getElementById("audioMonitorStatus");
  // Show genuine sensor ADC fields even when older firmware also labels the
  // record as relative_adc_activity / index_0_100. Prefer rawAdc because it is
  // the explicit hardware ADC field; never mistake a score-only record for ADC.
  const isDisplayableObservation = item => {
    if (!item || item.isSimulated === true ||
        ["browser_simulator", "manual", "manual_test"].includes(String(item.source || "").toLowerCase())) return false;
    const explicitAdc = item.rawAdc ?? item.raw_adc;
    const adc = Number(explicitAdc);
    if (explicitAdc !== undefined && explicitAdc !== null &&
        Number.isFinite(adc) && adc >= 0 && adc <= 1023) return true;
    const measurementType = String(item.measurementType || "").toLowerCase();
    const unit = String(item.unit || "").toLowerCase();
    const raw = Number(item.rawValue);
    return measurementType !== "relative_adc_activity" && unit !== "index_0_100" &&
      item.rawValue !== undefined && item.rawValue !== null &&
      Number.isFinite(raw) && raw >= 0 && raw <= 1023;
  };
  if (window.NoiseAudio) {
    window.NoiseAudio.init({
      onIncident: async incident => {
        if (!canEditAlerts || !window.NoiseMap || !window.NoiseMap.configured) {
          throw new Error("Sign in with an authorised Team Fearless account to save threshold incidents.");
        }
        if (cachedAlerts.some(alert => alert.id === incident.incidentId)) return { duplicate: true };
        return window.NoiseMap.addAlert({
          incidentId: incident.incidentId,
          locationId: incident.locationId,
          classroomName: incident.locationName,
          deviceId: incident.deviceId,
          rawAdc: incident.rawAdc,
          thresholdAdc: incident.thresholdAdc,
          triggerDurationSeconds: incident.durationSeconds,
          incidentStartedAt: incident.startAt,
          warningCount: 0,
          source: "web_audio_threshold"
        });
      }
    });
  }

  function updateAudioMonitorFromObservations(items) {
    if (!window.NoiseAudio) return;
    if (!canManageRecords) {
      window.NoiseAudio.resetAll();
      return;
    }
    const latestByLocation = new Map();
    (items || []).forEach(observation => {
      if (!observation || observation.isSimulated === true || !["arduino_uno_hc05", "esp8266_lm393"].includes(observation.source)) return;
      const device = cachedDevices.find(entry => entry.deviceId === observation.deviceId || entry.id === observation.deviceId);
      const locationId = observation.locationId || (device && device.locationId);
      const date = dashboardDate(observation.createdAt || observation.timestamp);
      if (!locationId || !date) return;
      const existing = latestByLocation.get(locationId);
      if (!existing || date.getTime() > existing.date.getTime()) {
        latestByLocation.set(locationId, { observation, device, date });
      }
    });

    const now = Date.now();
    latestByLocation.forEach((entry, locationId) => {
      const observation = entry.observation;
      const location = cachedLocations.find(item => item.id === locationId);
      const raw = observation.rawAdc ?? observation.raw_adc ?? observation.rawValue;
      window.NoiseAudio.evaluateReading({
        locationId,
        locationName: location ? location.name : "Classroom",
        deviceId: observation.deviceId,
        readingId: observation.id,
        adc: Number(raw),
        timestamp: entry.date.getTime(),
        source: observation.source,
        isOnline: Boolean(entry.device && getDeviceHeartbeatState(entry.device, now).online)
      });
    });

    cachedLocations.forEach(location => {
      if (!latestByLocation.has(location.id)) window.NoiseAudio.resetLocation(location.id);
    });
  }


  function setLoadingTimeout(element, loadingText, timeoutMessage, delayMs = 10000) {
    if (!element) return;
    window.setTimeout(() => {
      if (element.textContent.trim() === loadingText) element.textContent = timeoutMessage;
    }, delayMs);
  }

  function connectVisitorCounter() {
    if (!window.NoiseMap || !window.NoiseMap.configured) return;
    // Record each page load, including public visits. Public visitors never read the total.
    window.NoiseMap.incrementVisitorCount().catch(error => {
      console.error("Could not record website visit:", error);
    });
  }

  function setVisitorCounterVisibility(isEditor) {
    if (visitorStatCard) visitorStatCard.hidden = !isEditor;
    if (visitorAnalytics) visitorAnalytics.hidden = !isEditor;
    if (visitorCountUnsubscribe) {
      visitorCountUnsubscribe();
      visitorCountUnsubscribe = null;
    }
    if (visitorAnalyticsUnsubscribe) {
      visitorAnalyticsUnsubscribe();
      visitorAnalyticsUnsubscribe = null;
    }
    if (!isEditor || !window.NoiseMap || !window.NoiseMap.configured || !visitorCount) return;
    if (visitorCountStatus) visitorCountStatus.textContent = "Loading visit count…";
    setLoadingTimeout(visitorCountStatus, "Loading visit count…", "Visit count is taking too long to load. Check your connection.");
    visitorCountUnsubscribe = window.NoiseMap.subscribeVisitorCount(count => {
      visitorCount.textContent = Number(count).toLocaleString("en-IN");
      if (visitorCountStatus) visitorCountStatus.textContent = "All recorded website visits";
    }, error => {
      console.error("Could not load visitor count:", error);
      if (visitorCountStatus) visitorCountStatus.textContent = "Visit count unavailable";
    });
    const analyticsStatus = document.getElementById("visitorAnalyticsStatus");
    visitorAnalyticsUnsubscribe = window.NoiseMap.subscribeVisitorAnalytics(dailyCounts => {
      renderVisitorAnalytics(dailyCounts);
      if (analyticsStatus) analyticsStatus.textContent = "Live Firestore analytics · Daily totals recorded from the date analytics was enabled.";
    }, error => {
      console.error("Could not load visitor analytics:", error);
      if (analyticsStatus) analyticsStatus.textContent = "Analytics unavailable. Check Firestore rules and connection.";
    });
  }

  function indiaDateKey(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(date).reduce((result, item) => {
      if (item.type !== "literal") result[item.type] = item.value;
      return result;
    }, {});
    return parts.year + "-" + parts.month + "-" + parts.day;
  }

  function shiftDateKey(key, offset) {
    const [year, month, day] = key.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day + offset));
    return date.toISOString().slice(0, 10);
  }

  function renderVisitorAnalytics(dailyCounts) {
    const todayKey = indiaDateKey();
    const today = Number(dailyCounts[todayKey] || 0);
    const lastSevenKeys = Array.from({ length: 7 }, (_, index) => shiftDateKey(todayKey, index - 6));
    const week = lastSevenKeys.reduce((sum, key) => sum + Number(dailyCounts[key] || 0), 0);
    const monthPrefix = todayKey.slice(0, 7);
    const month = Object.entries(dailyCounts).reduce((sum, [key, count]) =>
      key.startsWith(monthPrefix) ? sum + Number(count || 0) : sum, 0);
    const format = value => Number(value).toLocaleString("en-IN");
    const todayEl = document.getElementById("visitsToday");
    const weekEl = document.getElementById("visitsWeek");
    const monthEl = document.getElementById("visitsMonth");
    if (todayEl) todayEl.textContent = format(today);
    if (weekEl) weekEl.textContent = format(week);
    if (monthEl) monthEl.textContent = format(month);

    const dailyChart = document.getElementById("visitorDailyChart");
    if (dailyChart) {
      dailyChart.innerHTML = "";
      const max = Math.max(1, ...lastSevenKeys.map(key => Number(dailyCounts[key] || 0)));
      lastSevenKeys.forEach(key => {
        const count = Number(dailyCounts[key] || 0);
        const column = document.createElement("div");
        column.className = "analytics-bar-column";
        const value = document.createElement("span");
        value.className = "analytics-bar-value";
        value.textContent = format(count);
        const track = document.createElement("div");
        track.className = "analytics-bar-track";
        const bar = document.createElement("div");
        bar.className = "analytics-bar";
        bar.style.height = (count ? Math.max(5, count / max * 100) : 0) + "%";
        track.appendChild(bar);
        const label = document.createElement("span");
        label.className = "analytics-bar-label";
        label.textContent = new Intl.DateTimeFormat("en-IN", {
          timeZone: "UTC", day: "numeric", month: "short"
        }).format(new Date(key + "T12:00:00Z"));
        column.append(value, track, label);
        dailyChart.appendChild(column);
      });
    }

    // Aggregate daily records into calendar months for the rolling 12-month view.
    const [year, monthNumber] = todayKey.split("-").map(Number);
    const monthKeys = Array.from({ length: 12 }, (_, index) => {
      const date = new Date(Date.UTC(year, monthNumber - 1 - (11 - index), 1));
      return date.toISOString().slice(0, 7);
    });
    const monthTotals = monthKeys.map(monthKey => ({
      key: monthKey,
      count: Object.entries(dailyCounts).reduce((sum, [dayKey, value]) =>
        dayKey.startsWith(monthKey) ? sum + Number(value || 0) : sum, 0)
    }));
    const monthlyChart = document.getElementById("visitorMonthlyChart");
    if (monthlyChart) {
      monthlyChart.innerHTML = "";
      const monthlyMax = Math.max(1, ...monthTotals.map(item => item.count));
      monthTotals.forEach(item => {
        const column = document.createElement("div");
        column.className = "analytics-bar-column";
        const value = document.createElement("span");
        value.className = "analytics-bar-value";
        value.textContent = format(item.count);
        const track = document.createElement("div");
        track.className = "analytics-bar-track";
        const bar = document.createElement("div");
        bar.className = "analytics-bar";
        bar.style.height = (item.count ? Math.max(5, item.count / monthlyMax * 100) : 0) + "%";
        track.appendChild(bar);
        const label = document.createElement("span");
        label.className = "analytics-bar-label";
        label.textContent = new Intl.DateTimeFormat("en-IN", {
          timeZone: "UTC", month: "short", year: "2-digit"
        }).format(new Date(item.key + "-15T12:00:00Z"));
        column.append(value, track, label);
        monthlyChart.appendChild(column);
      });
    }

    const previousMonthDate = new Date(Date.UTC(year, monthNumber - 2, 1));
    const previousMonthKey = previousMonthDate.toISOString().slice(0, 7);
    const previousMonthTotal = monthTotals.find(item => item.key === previousMonthKey)?.count || 0;
    const comparison = document.getElementById("visitorMonthComparison");
    if (comparison) {
      if (previousMonthTotal > 0) {
        const change = ((month - previousMonthTotal) / previousMonthTotal) * 100;
        const direction = change > 0 ? "up" : change < 0 ? "down" : "unchanged";
        comparison.textContent = Math.abs(change).toFixed(1) + "% " + direction + " vs last month";
        comparison.className = "analytics-comparison " + (change > 0 ? "is-up" : change < 0 ? "is-down" : "");
      } else {
        comparison.textContent = "Previous month has no recorded baseline yet";
        comparison.className = "analytics-comparison";
      }
    }
  }

  function showLogin(message) {
    if (authScreen) authScreen.hidden = false;
    if (appShell) appShell.hidden = true;
    if (authMessage) authMessage.textContent = message || "";
  }

  function showWorkspace(user, isEditor = false) {
    if (authScreen) authScreen.hidden = true;
    if (appShell) appShell.hidden = false;
    if (signedInEmail) signedInEmail.textContent = user ? (user.email || "Team member") : "Public view";
    if (teamSignInButton) teamSignInButton.hidden = Boolean(user);
    if (signOutButton) signOutButton.hidden = !user;
    if (locationForm) locationForm.hidden = !isEditor;
    setVisitorCounterVisibility(Boolean(user && isEditor));
    canEditAlerts = Boolean(user && isEditor);
    canEditLocations = Boolean(user && isEditor);
    canManageRecords = Boolean(user && isEditor);
    document.querySelectorAll('[data-team-only="true"]').forEach(element => {
      element.hidden = !canManageRecords;
    });
    ["deviceForm", "actionForm"].forEach(id => {
      const form = document.getElementById(id);
      if (form) form.hidden = !canManageRecords;
    });
    renderLocations(cachedLocations);
    renderAlerts(cachedAlerts);
    renderDevices(cachedDevices);
    renderObservations(cachedObservations);
    renderActions(cachedActions);
    renderDashboard();
  }

  if (teamSignInButton) teamSignInButton.addEventListener("click", () => showLogin(""));
  if (publicViewButton) publicViewButton.addEventListener("click", () => showWorkspace(null));

  // Keep the overview tied to saved Firestore records; never invent sample readings.
  function dashboardDate(value) {
    if (!value) return null;
    const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }


  function renderLiveMonitoring() {
    const rangeSelect = document.getElementById("liveMonitorRange");
    const locationSelect = document.getElementById("liveMonitorLocation");
    const chartWrap = document.getElementById("liveChartWrap");
    if (!rangeSelect || !chartWrap) return;
    const rangeDays = Number(rangeSelect.value || 7);
    const selectedLocation = locationSelect ? locationSelect.value : "all";
    const now = Date.now();
    const cutoff = now - rangeDays * 24 * 60 * 60 * 1000;
    const parseDate = item => dashboardDate(item.createdAt || item.timestamp);
    const matchesLocation = item => {
      if (selectedLocation === "all") return true;
      const device = cachedDevices.find(entry => entry.id === item.deviceId || entry.deviceId === item.deviceId);
      const selectedLocationRecord = cachedLocations.find(location => sameLocationId(location.id, selectedLocation));
      return locationIdentifierMatches(item.locationId, selectedLocationRecord) ||
        (!item.locationId && device && deviceBelongsToLocation(device, selectedLocationRecord));
    };
    // Keep the live dashboard focused on a readable window of the latest 30 real readings.
    // Older observations remain stored in Firestore; this only limits the dashboard display.
    const allInRange = cachedObservations.filter(isDisplayableObservation).filter(item => {
      const date = parseDate(item);
      const raw = Number(item.rawAdc ?? item.raw_adc ?? item.rawValue);
      return date && date.getTime() >= cutoff && date.getTime() <= now &&
        Number.isFinite(raw) && raw >= 0 && raw <= 1023 && matchesLocation(item);
    }).sort((a,b) => parseDate(a) - parseDate(b));
    const inRange = allInRange.slice(-30);
    const ordered = [...inRange];
    // The KPI always shows the newest valid physical reading for this location,
    // independent of the chart's selected time window.
    const latest = cachedObservations.filter(isDisplayableObservation).filter(item => {
      const date = parseDate(item);
      const raw = Number(item.rawAdc ?? item.raw_adc ?? item.rawValue);
      return date && Number.isFinite(raw) && raw >= 0 && raw <= 1023 && matchesLocation(item);
    }).sort((a, b) => parseDate(a).getTime() - parseDate(b).getTime()).slice(-1)[0] || null;
    const rawOf = item => Number(item.rawAdc ?? item.raw_adc ?? item.rawValue);
    const setText = (id,value) => { const el=document.getElementById(id); if(el) el.textContent=String(value); };

    setText("liveLatestValue", latest ? rawOf(latest) + " ADC" : "—");
    setText("liveLatestTime", latest ? formatReadingTime(latest.createdAt || latest.timestamp) : "No saved reading yet");
    setText("liveReadingCount", inRange.length);
    const relevantDevices = cachedDevices.filter(device =>
      selectedLocation === "all" || sameLocationId(device.locationId, selectedLocation) || (cachedLocations.some(location => sameLocationId(location.id, selectedLocation) && deviceBelongsToLocation(device, location)))
    );
    const reportingDevices = relevantDevices.filter(device => getDeviceHeartbeatState(device, now).online);
    setText("liveReportingDevices", reportingDevices.length);
    const heartbeatRecords = relevantDevices.map(device => {
      const value = device.lastHeartbeatAt || device.lastSeen;
      const date = dashboardDate(value);
      return date && date.getTime() <= now ? { value, date } : null;
    }).filter(Boolean).sort((a,b) => b.date.getTime() - a.date.getTime());
    const latestHeartbeat = heartbeatRecords[0] || null;
    const heartbeatAgeMs = latestHeartbeat ? now - latestHeartbeat.date.getTime() : null;
    const heartbeatAgeText = heartbeatAgeMs === null ? "" :
      heartbeatAgeMs < 10000 ? "just now" :
      Math.floor(heartbeatAgeMs / 1000) + "s ago";
    setText("liveHeartbeatAge", latestHeartbeat ? heartbeatAgeText :
      relevantDevices.length ? "Awaiting first heartbeat" : "No registered devices");

    const connection = document.getElementById("liveMonitorConnection");
    if (connection && observationsConnectionReady) {
      connection.className = "live-monitor-connection " +
        (reportingDevices.length ? "is-online" : relevantDevices.length ? "is-offline" : "is-waiting");
      const deviceSummary = relevantDevices.length ?
        reportingDevices.length + "/" + relevantDevices.length + " sensors online" :
        "No registered sensors";
      connection.textContent = "Firestore connected · " + deviceSummary +
        (latestHeartbeat ? " · heartbeat " + heartbeatAgeText : "");
    }
    const subtitle = document.getElementById("liveChartSubtitle");
    if (subtitle) subtitle.textContent = "Last " + rangeDays + (rangeDays === 1 ? " day" : " days") +
      " · " + inRange.length + " physical sensor reading(s)";
    chartWrap.innerHTML = "";
    if (!ordered.length) {
      const empty = document.createElement("p");
      empty.className = "dashboard-empty-text";
      empty.textContent = "No physical sensor readings are available in this time range yet."
      chartWrap.appendChild(empty);
    } else {
      const values = ordered.map(rawOf);
      const min = Math.min(...values), max = Math.max(...values), span = Math.max(1,max-min);
      const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
      svg.setAttribute("viewBox","0 0 760 245");
      svg.setAttribute("role","img");
      svg.setAttribute("aria-label","Raw ADC trend from physical sensor readings");
      [0,1,2,3].forEach(i => {
        const y = 25 + i*58;
        const grid = document.createElementNS("http://www.w3.org/2000/svg","line");
        grid.setAttribute("x1","48"); grid.setAttribute("x2","735");
        grid.setAttribute("y1",String(y)); grid.setAttribute("y2",String(y));
        grid.setAttribute("stroke","#e8eff1"); grid.setAttribute("stroke-dasharray","4 5");
        svg.appendChild(grid);
      });
      const points = values.map((value,index) => ({
        x:48+index*(687/Math.max(1,values.length-1)),
        y:205-((value-min)/span)*160
      }));
      if (points.length > 1) {
        const line = document.createElementNS("http://www.w3.org/2000/svg","polyline");
        line.setAttribute("points",points.map(p=>p.x.toFixed(1)+","+p.y.toFixed(1)).join(" "));
        line.setAttribute("fill","none"); line.setAttribute("stroke","#16a899");
        line.setAttribute("stroke-width","3"); line.setAttribute("stroke-linecap","round");
        line.setAttribute("stroke-linejoin","round"); svg.appendChild(line);
      }
      points.forEach((point,index) => {
        const dot = document.createElementNS("http://www.w3.org/2000/svg","circle");
        dot.setAttribute("cx",String(point.x)); dot.setAttribute("cy",String(point.y));
        dot.setAttribute("r","3.5");
        dot.setAttribute("fill","#0d887d");
        const title = document.createElementNS("http://www.w3.org/2000/svg","title");
        title.textContent = rawOf(ordered[index]) + " ADC · " +
          formatReadingTime(ordered[index].createdAt || ordered[index].timestamp);
        dot.appendChild(title); svg.appendChild(dot);
      });
      // Add readable timestamp labels along the X-axis without changing the auto-scaled Y-axis.
      const xAxis = document.createElementNS("http://www.w3.org/2000/svg","line");
      xAxis.setAttribute("x1","48"); xAxis.setAttribute("x2","735");
      xAxis.setAttribute("y1","205"); xAxis.setAttribute("y2","205");
      xAxis.setAttribute("stroke","#9aaeb8"); xAxis.setAttribute("stroke-opacity",".65");
      svg.appendChild(xAxis);

      const timeLabelCount = Math.min(6, ordered.length);
      const timeIndexes = [...new Set(Array.from({length:timeLabelCount},(_,i) =>
        Math.round(i * (ordered.length - 1) / Math.max(1,timeLabelCount - 1))))];
      timeIndexes.forEach(index => {
        const date = dashboardDate(ordered[index].createdAt || ordered[index].timestamp);
        if (!date) return;
        const x = points[index].x;
        const tick = document.createElementNS("http://www.w3.org/2000/svg","line");
        tick.setAttribute("x1",String(x)); tick.setAttribute("x2",String(x));
        tick.setAttribute("y1","205"); tick.setAttribute("y2","210");
        tick.setAttribute("stroke","#9aaeb8"); svg.appendChild(tick);

        const label = document.createElementNS("http://www.w3.org/2000/svg","text");
        label.setAttribute("x",String(x)); label.setAttribute("y","228");
        label.setAttribute("text-anchor",index===0?"start":index===ordered.length-1?"end":"middle");
        label.setAttribute("fill","#7892a6"); label.setAttribute("font-size","11");
        label.textContent = new Intl.DateTimeFormat("en-IN", {
          timeZone:"Asia/Kolkata", day:"2-digit", month:"short",
          hour:"2-digit", minute:"2-digit", hour12:false
        }).format(date);
        svg.appendChild(label);
      });
      const maxLabel = document.createElementNS("http://www.w3.org/2000/svg","text");
      maxLabel.setAttribute("x","8"); maxLabel.setAttribute("y","30"); maxLabel.textContent=String(max);
      const minLabel = document.createElementNS("http://www.w3.org/2000/svg","text");
      minLabel.setAttribute("x","8"); minLabel.setAttribute("y","208"); minLabel.textContent=String(min);
      svg.append(maxLabel,minLabel); chartWrap.appendChild(svg);
      const note = document.createElement("p"); note.className="live-chart-footnote";
      note.textContent = ordered.length + " physical sensor readings · " + min + "–" + max +
        " ADC · raw ADC is not calibrated dB/dB(A).";
      chartWrap.appendChild(note);
    }

    // Location comparisons use the same saved dataset shown in the main trend.
    const locationBuckets = new Map();
    inRange.forEach(item => {
      const raw = rawOf(item);
      const device = cachedDevices.find(entry => entry.id === item.deviceId || entry.deviceId === item.deviceId);
      const locationId = item.locationId || (device && device.locationId) || "unassigned";
      const location = cachedLocations.find(entry => entry.id === locationId);
      const name = location ? location.name : (locationId === "unassigned" ? "Unassigned" : locationId);
      if (!locationBuckets.has(name)) locationBuckets.set(name,[]);
      locationBuckets.get(name).push(raw);
    });
    const locationWrap = document.getElementById("liveLocationChartWrap");
    if (locationWrap) {
      locationWrap.innerHTML = "";
      const groups = [...locationBuckets.entries()].map(([name,values]) => ({
        name,count:values.length,average:values.reduce((sum,v)=>sum+v,0)/values.length
      })).sort((a,b)=>b.average-a.average);
      if (!groups.length) {
        const empty = document.createElement("p"); empty.className="dashboard-empty-text";
        empty.textContent="No saved readings with location information are available in this time range.";
        locationWrap.appendChild(empty);
      } else {
        const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
        svg.setAttribute("viewBox","0 0 760 "+Math.max(170,groups.length*58+35));
        svg.setAttribute("role","img"); svg.setAttribute("aria-label","Average raw ADC by monitoring location");
        const maxAvg = Math.max(1,...groups.map(g=>g.average));
        groups.forEach((group,index) => {
          const y=18+index*58;
          const label=document.createElementNS("http://www.w3.org/2000/svg","text");
          label.setAttribute("x","8"); label.setAttribute("y",String(y+17));
          label.textContent=group.name.length>20?group.name.slice(0,18)+"…":group.name; svg.appendChild(label);
          const bar=document.createElementNS("http://www.w3.org/2000/svg","rect");
          bar.setAttribute("x","190"); bar.setAttribute("y",String(y));
          bar.setAttribute("width",String(500*group.average/maxAvg)); bar.setAttribute("height","25");
          bar.setAttribute("rx","5"); bar.setAttribute("fill","#5b8fc5"); svg.appendChild(bar);
          const val=document.createElementNS("http://www.w3.org/2000/svg","text");
          val.setAttribute("x",String(198+500*group.average/maxAvg)); val.setAttribute("y",String(y+17));
          val.textContent=Math.round(group.average)+" ADC · n="+group.count; svg.appendChild(val);
        });
        locationWrap.appendChild(svg);
        const note=document.createElement("p"); note.className="live-chart-footnote";
        note.textContent="Averages use physical sensor readings. They are descriptive raw ADC comparisons, not calibrated noise-level rankings.";
        locationWrap.appendChild(note);
      }
    }

    const rowsWrap = document.getElementById("liveRealReadings");
    if (rowsWrap) {
      rowsWrap.innerHTML = "";
      const rows = [...ordered].reverse().slice(0,20);
      if (!rows.length) {
        const empty=document.createElement("p"); empty.className="dashboard-empty-text";
        empty.textContent="No saved readings in this range.";
        rowsWrap.appendChild(empty);
      } else rows.forEach(item => {
        const device=cachedDevices.find(entry=>entry.id===item.deviceId || entry.deviceId===item.deviceId);
        const location=cachedLocations.find(entry=>entry.id===item.locationId) ||
          (device?cachedLocations.find(entry=>entry.id===device.locationId):null);
        const row=document.createElement("div"); row.className="live-monitor-row";
        const main=document.createElement("div");
        const title=document.createElement("strong");
        title.textContent=(location?location.name:"Unassigned location")+" · "+(device?device.deviceId:"Unlinked device");
        const meta=document.createElement("span");
        meta.textContent=formatReadingTime(item.createdAt||item.timestamp)+" · "+(item.source||"source not specified");
        const value=document.createElement("b"); value.textContent=rawOf(item)+" ADC";
        main.append(title,meta); row.append(main,value);
        rowsWrap.appendChild(row);
      });
    }
  }

  const liveRangeControl = document.getElementById("liveMonitorRange");
  const liveLocationControl = document.getElementById("liveMonitorLocation");
  if (liveRangeControl) liveRangeControl.addEventListener("change", renderLiveMonitoring);
  if (liveLocationControl) liveLocationControl.addEventListener("change", renderLiveMonitoring);

  function populateLiveMonitoringLocations(locations) {
    const select = document.getElementById("liveMonitorLocation");
    if (!select) return;
    const previous = select.value || "all";
    select.innerHTML = '<option value="all">All locations</option>';
    locations.forEach(location => {
      const option = document.createElement("option");
      option.value = location.id;
      option.textContent = location.name || "Unnamed location";
      select.appendChild(option);
    });
    select.value = locations.some(location => location.id === previous) ? previous : "all";
  }

  function renderDashboard() {
    renderLiveMonitoring();
    const activeLocations = cachedLocations.filter(item => getLocationLiveState(item, Date.now()).active);
    const now = Date.now();
    const recentlyReporting = cachedDevices.filter(device =>
      getDeviceHeartbeatState(device, now).online
    ).length;
    const openAlerts = cachedAlerts.filter(alert => alert.status !== "resolved");

    const setValue = (id, value) => {
      const element = document.getElementById(id);
      if (element) element.textContent = String(value);
    };
    setValue("dashboardActiveLocations", activeLocations.length);
    setValue("dashboardDeviceTotal", cachedDevices.length);
    setValue("dashboardRecentDevices", recentlyReporting);
    setValue("dashboardOpenAlerts", openAlerts.length);
    const setupNotice = document.getElementById("dashboardSetupNotice");
    if (setupNotice) setupNotice.hidden = cachedLocations.length > 0 || cachedDevices.length > 0 || cachedObservations.some(isDisplayableObservation);

    const readingsList = document.getElementById("dashboardLatestReadings");
    if (readingsList) {
      readingsList.innerHTML = "";
      const recentObservations = cachedObservations.filter(isDisplayableObservation).sort((a, b) => {
        const ad = dashboardDate(a.createdAt || a.timestamp);
        const bd = dashboardDate(b.createdAt || b.timestamp);
        return (bd ? bd.getTime() : 0) - (ad ? ad.getTime() : 0);
      }).slice(0, 5);
      if (!recentObservations.length) {
        readingsList.innerHTML = '<p class="dashboard-empty-text">No sensor readings recorded yet.</p>';
      } else {
        recentObservations.forEach(observation => {
          const device = cachedDevices.find(item => item.id === observation.deviceId || item.deviceId === observation.deviceId);
          const location = cachedLocations.find(item => item.id === observation.locationId) ||
            (device ? cachedLocations.find(item => item.id === device.locationId) : null);
          const raw = observation.rawAdc ?? observation.raw_adc ?? observation.rawValue;
          const row = document.createElement("article");
          row.className = "dashboard-record";
          const main = document.createElement("div");
          const title = document.createElement("strong");
          title.textContent = location ? location.name : (device ? device.deviceId : "Unassigned reading");
          const meta = document.createElement("span");
          meta.textContent = (device ? device.deviceId : "Device not linked") + " · " + formatReadingTime(observation.createdAt || observation.timestamp);
          main.append(title, meta);
          const value = document.createElement("b");
          value.className = "dashboard-reading-value";
          value.textContent = raw === undefined || raw === null ? "—" : String(raw) + " ADC";
          row.append(main, value);
          readingsList.appendChild(row);
        });
      }
    }

    const alertsList = document.getElementById("dashboardRecentAlerts");
    if (alertsList) {
      alertsList.innerHTML = "";
      const recent = [...cachedAlerts].sort((a, b) => {
        const ad = dashboardDate(a.createdAt);
        const bd = dashboardDate(b.createdAt);
        return (bd ? bd.getTime() : 0) - (ad ? ad.getTime() : 0);
      }).slice(0, 5);
      if (!recent.length) {
        alertsList.innerHTML = '<p class="dashboard-empty-text">No alerts recorded yet.</p>';
      } else {
        recent.forEach(alert => {
          const row = document.createElement("article");
          row.className = "dashboard-record";
          const main = document.createElement("div");
          const title = document.createElement("strong");
          title.textContent = alert.classroomName || "Unknown location";
          const meta = document.createElement("span");
          meta.textContent = formatAlertTime(alert.createdAt) + " · " +
            (Number.isFinite(Number(alert.rawAdc)) ? alert.rawAdc + " ADC" : "Reading unavailable");
          main.append(title, meta);
          const status = document.createElement("b");
          status.className = "dashboard-alert-status " + (alert.status || "open");
          status.textContent = alert.status === "resolved" ? "Resolved" :
            alert.status === "acknowledged" ? "Acknowledged" : "Open";
          row.append(main, status);
          alertsList.appendChild(row);
        });
      }
    }

    const locationsList = document.getElementById("dashboardLocationLinks");
    if (locationsList) {
      locationsList.innerHTML = "";
      if (!cachedLocations.length) {
        locationsList.innerHTML = '<p class="dashboard-empty-text">No locations added yet.</p>';
      } else {
        cachedLocations.forEach(location => {
          const link = document.createElement("a");
          link.className = "dashboard-location-link";
          link.href = "#location-" + encodeURIComponent(location.id);
          const name = document.createElement("strong");
          name.textContent = location.name || "Unnamed location";
          const status = document.createElement("span");
          const liveState = getLocationLiveState(location);
          status.className = "location-live-status" + (liveState.active ? " is-active" : " is-offline");
          status.textContent = liveState.label;
          link.append(name, status);
          locationsList.appendChild(link);
        });
      }
    }
  }

  // The dashboard is public by default. Firebase authentication only unlocks team editing.
  function renderLocations(locations) {
    if (!locationList) return;
    locationList.innerHTML = "";
    if (!locations.length) {
      if (locationEmpty) locationEmpty.hidden = false;
      return;
    }
    if (locationEmpty) locationEmpty.hidden = true;
    locations.forEach(location => {
      const row = document.createElement("article");
      row.className = "firestore-location-card";
      const details = document.createElement("div");
      details.className = "firestore-location-details";
      const name = document.createElement("h3");
      name.textContent = location.name || "Unnamed location";
      const description = document.createElement("p");
      description.textContent = location.description || "No description added.";
      const meta = document.createElement("span");
      const liveState = getLocationLiveState(location);
      meta.className = "firestore-location-status" + (liveState.active ? " is-active" : " is-offline");
      meta.textContent = liveState.label;
      details.append(name, description);
      const openLink = document.createElement("a");
      openLink.className = "location-open-link";
      openLink.href = "#location-" + encodeURIComponent(location.id);
      openLink.textContent = "Open location →";
      details.appendChild(openLink);
      row.append(details, meta);
      if (canEditLocations) {
        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className = "location-delete-button";
        deleteButton.textContent = "Delete classroom";
        deleteButton.setAttribute("aria-label", "Delete " + (location.name || "classroom"));
        deleteButton.addEventListener("click", async () => {
          const classroomName = location.name || "this classroom";
          const confirmed = window.confirm(
            'Delete "' + classroomName + '"? Only the classroom record will be deleted. Devices, observations, and alerts linked to it will remain.'
          );
          if (!confirmed) return;
          deleteButton.disabled = true;
          deleteButton.textContent = "Deleting…";
          try {
            await window.NoiseMap.deleteLocation(location.id);
          } catch (error) {
            console.error("Could not delete classroom:", error);
            window.alert(error.code === "permission-denied"
              ? "Permission denied. Sign in with an authorised Team Fearless account."
              : "Could not delete this classroom. Please try again.");
            deleteButton.disabled = false;
            deleteButton.textContent = "Delete classroom";
          }
        });
        row.appendChild(deleteButton);
      }
      locationList.appendChild(row);
    });
  }

  // Build a schematic, interactive room grid from the live public location and observation records.
  function renderCampusFloorplan() {
    const container = document.getElementById("campusFloorplan");
    if (!container) return;
    container.setAttribute("aria-busy", "false");
    container.innerHTML = "";

    const floors = [
      { label: "2nd Floor", rooms: ["202", "203", "204", "205", "420", "421"] },
      { label: "3rd Floor", rooms: ["301", "302", "303", "304", "305", "306", "307"] }
    ];

    const timestampOf = item => {
      const value = item && (item.createdAt || item.timestamp);
      const date = value && typeof value.toDate === "function" ? value.toDate() : new Date(value || 0);
      return Number.isNaN(date.getTime()) ? 0 : date.getTime();
    };
    const roomCodeOf = location => {
      const text = String(location.roomNumber || location.room || location.name || "");
      const direct = String(location.id || "") + " " + text;
      const match = direct.match(/(?:^|[^0-9])(202|203|204|205|301|302|303|304|305|306|307|420|421)(?:[^0-9]|$)/);
      if (match) return match[1];
      // The Room 420 monitoring point is also referred to as the Grade 10 classroom.
      return /(?:10th|grade\s*10|class\s*10|10\s*th)/i.test(text) ? "420" : null;
    };
    const latestForLocation = location => {
      const records = cachedObservations.filter(isDisplayableObservation).filter(item => {
        const device = cachedDevices.find(entry => entry.id === item.deviceId || entry.deviceId === item.deviceId);
        const recordLocationId = item.locationId || (device && device.locationId);
        return locationIdentifierMatches(recordLocationId, location);
      }).sort((a, b) => timestampOf(b) - timestampOf(a));
      return records[0] || null;
    };

    floors.forEach(floor => {
      const section = document.createElement("section");
      section.className = "floorplan-floor";
      const heading = document.createElement("h3");
      heading.className = "floorplan-floor-title";
      heading.textContent = floor.label;
      section.appendChild(heading);
      const grid = document.createElement("div");
      grid.className = "floorplan-grid";
      floor.rooms.forEach(roomNumber => {
        const location = cachedLocations.find(item => roomCodeOf(item) === roomNumber);
        // Also recognise a physical device assigned directly to the classroom number,
        // even if the location document has a different name or has not been created.
        const roomDevices = cachedDevices.filter(device =>
          location ? deviceBelongsToLocation(device, location) : sameLocationId(device.locationId, roomNumber)
        );
        const card = document.createElement(location ? "a" : "article");
        const record = location ? latestForLocation(location) : cachedObservations
          .filter(isDisplayableObservation)
          .filter(item => roomDevices.some(device => observationMatchesDevice(item, device) ||
            sameLocationId(item.locationId, roomNumber)))
          .sort((a, b) => timestampOf(b) - timestampOf(a))[0] || null;
        const rawValue = record && (record.rawAdc ?? record.raw_adc ?? record.rawValue);
        const raw = rawValue === undefined || rawValue === null ? NaN : Number(rawValue);
        const valid = Number.isFinite(raw) && raw >= 0 && raw <= 1023;
        const onlineCount = roomDevices.filter(device => getDeviceHeartbeatState(device).online).length;
        const plannedCount = roomDevices.filter(device => getDeviceHeartbeatState(device).label === "Planned").length;
        const connectionState = !roomDevices.length ? "no-sensor"
          : onlineCount ? "online" : plannedCount === roomDevices.length ? "planned" : "offline";
        const level = connectionState === "online" ? "is-green"
          : connectionState === "planned" ? "is-planned" : "no-reading";
        card.className = "floorplan-room " + level + (location || roomDevices.length ? "" : " is-unregistered");
        if (location) {
          card.href = "#location-" + encodeURIComponent(location.id);
          card.setAttribute("aria-label", "Room " + roomNumber + ", sensor " + connectionState +
            (valid ? ", latest raw ADC " + raw : ", no non-simulated reading"));
        } else {
          card.setAttribute("aria-label", "Room " + roomNumber + (roomDevices.length
            ? ", " + roomDevices.length + " registered sensor(s), " + connectionState
            : ", no sensor registered"));
        }
        const number = document.createElement("span");
        number.className = "floorplan-room-number";
        number.textContent = "ROOM";
        const name = document.createElement("strong");
        name.className = "floorplan-room-name";
        name.textContent = roomNumber;
        const reading = document.createElement("span");
        reading.className = "floorplan-room-reading";
        reading.textContent = valid ? raw + " ADC" : !roomDevices.length ? "No sensor registered" : "No live reading";
        const status = document.createElement("span");
        status.className = "floorplan-room-status";
        status.textContent = !roomDevices.length ? "NO SENSOR"
          : connectionState === "online" ? "ONLINE · " + onlineCount + "/" + roomDevices.length
          : connectionState === "planned" ? "PLANNED"
          : "OFFLINE";
        card.append(number, name, reading, status);
        if (record) {
          const time = document.createElement("small");
          time.className = "floorplan-room-time";
          time.textContent = "Updated " + formatReadingTime(record.timestamp || record.createdAt);
          card.appendChild(time);
        }
        grid.appendChild(card);
      });
      section.appendChild(grid);
      container.appendChild(section);
    });
    renderExploreMap();
  }

  // Interactive campus and city views use the same Firestore-backed caches as the dashboard.
  let puneLeafletMap = null;
  let puneMarkerLayer = null;
  let activeMapView = "campus";
  function initialisePuneMap() {
    const element = document.getElementById("puneNoiseMap");
    if (!element || puneLeafletMap) return;
    if (!window.L) {
      element.textContent = "The interactive map library could not be loaded. Check your internet connection and refresh.";
      return;
    }
    puneLeafletMap = L.map(element, { scrollWheelZoom: true }).setView([18.5204, 73.8567], 11);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
    }).addTo(puneLeafletMap);
    puneMarkerLayer = L.layerGroup().addTo(puneLeafletMap);
    window.setTimeout(() => puneLeafletMap && puneLeafletMap.invalidateSize(), 120);
    renderExploreMap();
  }
  function setMapView(view) {
    activeMapView = view === "pune" ? "pune" : "campus";
    const campus = document.getElementById("campusMapView");
    const pune = document.getElementById("puneMapView");
    if (campus) campus.hidden = activeMapView !== "campus";
    if (pune) pune.hidden = activeMapView !== "pune";
    document.querySelectorAll("[data-map-view]").forEach(button => {
      const active = button.dataset.mapView === activeMapView;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    if (activeMapView === "pune") {
      initialisePuneMap();
      window.setTimeout(() => puneLeafletMap && puneLeafletMap.invalidateSize(), 120);
    }
  }
  document.querySelectorAll("[data-map-view]").forEach(button =>
    button.addEventListener("click", () => setMapView(button.dataset.mapView))
  );
  function latestMapObservation(location) {
    const matches = cachedObservations.filter(item => isDisplayableObservation(item) &&
      locationIdentifierMatches(item.locationId || (cachedDevices.find(device =>
        observationMatchesDevice(item, device)) || {}).locationId, location));
    matches.sort((a,b) => {
      const da = dashboardDate(a.createdAt || a.timestamp);
      const db = dashboardDate(b.createdAt || b.timestamp);
      return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
    });
    return matches[0] || null;
  }
  function renderExploreMap() {
    const campusSource = document.getElementById("campusFloorplan");
    const campusTarget = document.getElementById("exploreCampusFloorplan");
    if (campusSource && campusTarget) campusTarget.innerHTML = campusSource.innerHTML ||
      '<p class="floorplan-empty">No campus locations have been registered yet.</p>';
    const onlineCount = cachedDevices.filter(device => getDeviceHeartbeatState(device).online).length;
    const geoLocations = cachedLocations.filter(location => {
      const lat = Number(location.latitude ?? location.lat);
      const lon = Number(location.longitude ?? location.lng ?? location.lon);
      return Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
        Number.isFinite(lon) && lon >= -180 && lon <= 180;
    });
    const setText = (id, value) => {
      const node = document.getElementById(id);
      if (node) node.textContent = String(value);
    };
    setText("mapLocationCount", cachedLocations.length);
    setText("mapOnlineCount", onlineCount);
    setText("mapGeoCount", geoLocations.length);
    setText("mapDataStatus", observationsConnectionReady ? "Live Firestore records" : "Waiting for Firestore");
    const list = document.getElementById("puneMapLocationList");
    if (list) {
      list.innerHTML = "";
      if (!cachedLocations.length) {
        list.innerHTML = '<p class="dashboard-empty-text">No monitoring locations are registered yet.</p>';
      } else {
        cachedLocations.forEach(location => {
          const lat = Number(location.latitude ?? location.lat);
          const lon = Number(location.longitude ?? location.lng ?? location.lon);
          const hasCoords = Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
            Number.isFinite(lon) && lon >= -180 && lon <= 180;
          const devices = cachedDevices.filter(device => deviceBelongsToLocation(device, location));
          const online = devices.filter(device => getDeviceHeartbeatState(device).online).length;
          const reading = latestMapObservation(location);
          const raw = reading && Number(reading.rawAdc ?? reading.raw_adc ?? reading.rawValue);
          const row = document.createElement("button");
          row.type = "button";
          row.className = "pune-map-location-item";
          const title = document.createElement("strong");
          title.textContent = location.name || "Unnamed location";
          const detail = document.createElement("span");
          detail.textContent = hasCoords ? lat.toFixed(5) + ", " + lon.toFixed(5) :
            "Coordinates not added yet";
          const status = document.createElement("small");
          status.textContent = (online ? online + " sensor(s) online" : devices.length ? "Sensor offline" : "No sensor assigned") +
            (Number.isFinite(raw) ? " · " + raw + " ADC" : " · No live reading");
          row.append(title, detail, status);
          row.disabled = !hasCoords;
          if (hasCoords) row.addEventListener("click", () => {
            setMapView("pune");
            if (puneLeafletMap) {
              puneLeafletMap.setView([lat, lon], 16);
              if (puneMarkerLayer) puneMarkerLayer.eachLayer(marker => {
                if (marker._nmLocationId === location.id) marker.openPopup();
              });
            }
          });
          list.appendChild(row);
        });
      }
    }
    if (puneMarkerLayer) {
      puneMarkerLayer.clearLayers();
      geoLocations.forEach(location => {
        const lat = Number(location.latitude ?? location.lat);
        const lon = Number(location.longitude ?? location.lng ?? location.lon);
        const devices = cachedDevices.filter(device => deviceBelongsToLocation(device, location));
        const online = devices.some(device => getDeviceHeartbeatState(device).online);
        const reading = latestMapObservation(location);
        const raw = reading ? Number(reading.rawAdc ?? reading.raw_adc ?? reading.rawValue) : NaN;
        const marker = L.marker([lat, lon], {
          icon: L.divIcon({
            className: "nm-map-marker-shell",
            html: '<span class="nm-map-marker ' + (online ? "is-online" : "is-offline") + '"></span>',
            iconSize: [22,22], iconAnchor: [11,11]
          })
        }).addTo(puneMarkerLayer);
        marker._nmLocationId = location.id;
        const popup = document.createElement("div");
        popup.className = "nm-map-popup";
        const name = document.createElement("strong");
        name.textContent = location.name || "Monitoring location";
        const line = document.createElement("span");
        line.textContent = Number.isFinite(raw) ? raw + " raw ADC" : "No recent physical reading";
        const state = document.createElement("small");
        state.textContent = online ? "Sensor online" : devices.length ? "Sensor offline" : "No sensor assigned";
        popup.append(name, line, state);
        marker.bindPopup(popup);
      });
    }
  }

  document.querySelector('[data-page="explore-map"]')?.addEventListener("click", () => {
    setMapView(activeMapView);
    renderExploreMap();
  });

  function locationReadingDate(item) {
    const value = item && (item.createdAt || item.timestamp);
    if (!value) return null;
    const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function makeLocationDetailSection(location) {
    const section = document.createElement("section");
    section.className = "page-content secondary-page location-detail-page";
    section.id = "location-" + location.id;

    const back = document.createElement("a");
    back.className = "text-link location-back-link";
    back.href = "#locations";
    back.textContent = "← All locations";
    section.appendChild(back);

    const eyebrow = document.createElement("div");
    eyebrow.className = "eyebrow";
    eyebrow.textContent = "LOCATION MONITORING";
    section.appendChild(eyebrow);

    const heading = document.createElement("h1");
    heading.textContent = location.name || "Unnamed location";
    section.appendChild(heading);

    const intro = document.createElement("p");
    intro.className = "intro";
    intro.textContent = location.description || "Location-specific sensor readings and monitoring history.";
    section.appendChild(intro);

    const rangeControls = document.createElement("div");
    rangeControls.className = "location-range-controls";
    const rangeLabel = document.createElement("label");
    rangeLabel.textContent = "History range";
    rangeLabel.htmlFor = "locationRange-" + location.id;
    const rangeSelect = document.createElement("select");
    rangeSelect.id = "locationRange-" + location.id;
    [["24","Last 24 hours"],["7","Last 7 days"],["30","Last 30 days"],["all","All loaded history"]].forEach(([value,label]) => {
      const option = document.createElement("option");
      option.value = value; option.textContent = label; rangeSelect.appendChild(option);
    });
    rangeSelect.value = locationHistoryRanges[location.id] || "all";
    rangeSelect.addEventListener("change", () => {
      locationHistoryRanges[location.id] = rangeSelect.value;
      renderLocationDetailPages();
    });
    rangeControls.append(rangeLabel,rangeSelect);
    section.appendChild(rangeControls);

    const devices = cachedDevices.filter(device => deviceBelongsToLocation(device, location));
    const observations = cachedObservations.filter(isDisplayableObservation).filter(item => {
      if (item.locationId) return locationIdentifierMatches(item.locationId, location);
      return devices.some(device => observationMatchesDevice(item, device));
    }).sort((a,b) => (locationReadingDate(b)?.getTime() || 0) - (locationReadingDate(a)?.getTime() || 0));
    const selectedRange = locationHistoryRanges[location.id] || "all";
    const rangeCutoff = selectedRange === "all" ? 0 : Date.now() - Number(selectedRange) * 24 * 60 * 60 * 1000;
    const historyObservations = observations.filter(item => {
      const date = locationReadingDate(item);
      return date && date.getTime() >= rangeCutoff;
    });
    const historyAlerts = cachedAlerts.filter(alert => {
      const belongsToLocation = alert.locationId === location.id || (!alert.locationId && alert.classroomName === location.name);
      const date = locationReadingDate({timestamp: alert.createdAt});
      return belongsToLocation && date && date.getTime() >= rangeCutoff;
    }).sort((a,b) => (locationReadingDate({timestamp:b.createdAt})?.getTime() || 0) - (locationReadingDate({timestamp:a.createdAt})?.getTime() || 0));
    const latestByDevice = devices.map(device => ({
      device,
      latest: observations.filter(isDisplayableObservation).find(item => observationMatchesDevice(item, device)) || null
    }));
    const latestObservation = observations.find(isDisplayableObservation) || null;
    const liveState = getLocationLiveState(location);
    const onlineDeviceCount = devices.filter(device => getDeviceHeartbeatState(device).online).length;
    const isRecent = liveState.active;
    const summary = document.createElement("div");
    summary.className = "location-detail-summary";
    const summaryItems = [
      ["Location status", liveState.label],
      ["Registered sensors", String(devices.length)],
      ["Sensor status", isRecent ? onlineDeviceCount + " active · sending readings" : devices.length ? "Offline · no recent readings" : "No sensor assigned"],
      ["Latest raw reading", latestObservation ? String(latestObservation.rawAdc ?? latestObservation.raw_adc ?? latestObservation.rawValue ?? "—") + " ADC" : "—"]
    ];
    summaryItems.forEach(([label,value]) => {
      const card = document.createElement("article");
      card.className = "location-detail-stat";
      const small = document.createElement("span"); small.textContent = label;
      const strong = document.createElement("strong"); strong.textContent = value;
      card.append(small,strong); summary.appendChild(card);
    });
    section.appendChild(summary);

    const statusNote = document.createElement("p");
    statusNote.className = "location-detail-note";
    statusNote.textContent = "Online means an authenticated server heartbeat was received within the last 60 seconds (allowing brief network delays). Last reading time is shown separately. Raw ADC readings are not dB or dB(A).";
    section.appendChild(statusNote);

    const devicePanel = document.createElement("section");
    devicePanel.className = "panel location-detail-panel";
    const deviceHeading = document.createElement("div");
    deviceHeading.className = "panel-heading";
    const deviceTitle = document.createElement("div");
    const deviceH = document.createElement("h2"); deviceH.textContent = "Assigned sensors";
    const deviceP = document.createElement("p"); deviceP.textContent = "Devices registered at this monitoring location";
    deviceTitle.append(deviceH,deviceP); deviceHeading.appendChild(deviceTitle); devicePanel.appendChild(deviceHeading);
    if (!devices.length) {
      const empty = document.createElement("p"); empty.className = "dashboard-empty-text"; empty.textContent = "No sensors are assigned to this location yet."; devicePanel.appendChild(empty);
    } else {
      devices.forEach(device => {
        const row = document.createElement("div"); row.className = "location-detail-device";
        const name = document.createElement("strong"); name.textContent = device.deviceId || "Unnamed device";
        const status = document.createElement("span");
        const latest = latestByDevice.find(item => item.device.id === device.id)?.latest;
        const date = locationReadingDate(latest);
        const heartbeat = getDeviceHeartbeatState(device);
        status.className = "device-monitor-status " + (heartbeat.online ? "is-online" : heartbeat.label === "Planned" ? "is-planned" : "is-offline");
        status.textContent = heartbeat.label;
        row.append(name,status);
        const meta = document.createElement("small");
        const latestRaw = latest ? (latest.rawAdc ?? latest.raw_adc ?? latest.rawValue) : null;
        meta.textContent = (device.hardware || "Hardware not specified") + " · " + heartbeat.detail + " · Latest reading: " + (latestRaw === null || latestRaw === undefined ? "Not recorded" : latestRaw + " ADC") + " · " + (latest ? formatReadingTime(latest.createdAt || latest.timestamp) : "No timestamp");
        row.appendChild(meta);
        devicePanel.appendChild(row);
      });
    }
    section.appendChild(devicePanel);

    const historyPanel = document.createElement("section");
    historyPanel.className = "panel location-detail-panel";
    const historyHeading = document.createElement("div"); historyHeading.className = "panel-heading";
    const historyTitle = document.createElement("div");
    const historyH = document.createElement("h2"); historyH.textContent = "Historical readings";
    const historyP = document.createElement("p"); historyP.textContent = "Saved raw ADC observations for this location";
    historyTitle.append(historyH,historyP); historyHeading.appendChild(historyTitle); historyPanel.appendChild(historyHeading);
    const chartableObservations = historyObservations.filter(item => Number.isFinite(Number(item.rawAdc ?? item.raw_adc ?? item.rawValue)));
    if (chartableObservations.length >= 2) {
      const chartWrap = document.createElement("div"); chartWrap.className = "location-history-chart";
      const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
      svg.setAttribute("viewBox","0 0 600 180"); svg.setAttribute("role","img");
      svg.setAttribute("aria-label","Historical raw ADC readings for " + (location.name || "this location"));
      const valid = chartableObservations.slice(0,30).reverse();
      if (valid.length >= 2) {
        const values = valid.map(item => Number(item.rawAdc ?? item.raw_adc ?? item.rawValue));
        const min = Math.min(...values), max = Math.max(...values), range = Math.max(1,max-min);
        const points = values.map((value,index) => {
          const x = 24 + index * (552 / Math.max(1,values.length-1));
          const y = 150 - ((value-min)/range)*112;
          return x.toFixed(1)+","+y.toFixed(1);
        }).join(" ");
        const line = document.createElementNS("http://www.w3.org/2000/svg","polyline");
        line.setAttribute("points",points); line.setAttribute("fill","none");
        line.setAttribute("stroke","#16a899"); line.setAttribute("stroke-width","3");
        line.setAttribute("stroke-linecap","round"); line.setAttribute("stroke-linejoin","round");
        svg.appendChild(line);
        const minLabel = document.createElementNS("http://www.w3.org/2000/svg","text");
        minLabel.setAttribute("x","24"); minLabel.setAttribute("y","34"); minLabel.textContent = "Min " + min + " ADC";
        const maxLabel = document.createElementNS("http://www.w3.org/2000/svg","text");
        maxLabel.setAttribute("x","576"); maxLabel.setAttribute("y","16"); maxLabel.setAttribute("text-anchor","end"); maxLabel.textContent = "Max " + max + " ADC";
        svg.append(minLabel,maxLabel);
        const firstDate = locationReadingDate(valid[0]);
        const lastDate = locationReadingDate(valid[valid.length - 1]);
        const makeTimeLabel = date => date ? new Intl.DateTimeFormat("en-IN", {day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"}).format(date) : "Time unavailable";
        const startLabel = document.createElementNS("http://www.w3.org/2000/svg","text");
        startLabel.setAttribute("x","24"); startLabel.setAttribute("y","170"); startLabel.textContent = makeTimeLabel(firstDate);
        const endLabel = document.createElementNS("http://www.w3.org/2000/svg","text");
        endLabel.setAttribute("x","576"); endLabel.setAttribute("y","170"); endLabel.setAttribute("text-anchor","end"); endLabel.textContent = makeTimeLabel(lastDate);
        svg.append(startLabel,endLabel);
      }
      chartWrap.appendChild(svg); historyPanel.appendChild(chartWrap);
      const chartNote = document.createElement("p"); chartNote.className = "location-detail-note";
      chartNote.textContent = "Chart uses up to 30 latest physical sensor readings. Values are raw ADC, not calibrated sound levels."
      historyPanel.appendChild(chartNote);
    } else {
      const empty = document.createElement("p"); empty.className = "dashboard-empty-text";
      empty.textContent = historyObservations.length ? "More physical sensor readings are needed to display a trend graph." : "No physical sensor readings recorded for this location in the selected time range."
      historyPanel.appendChild(empty);
    }
    const tableWrap = document.createElement("div"); tableWrap.className = "location-history-table";
    if (historyObservations.length) {
      historyObservations.slice(0,20).forEach(item => {
        const row = document.createElement("div"); row.className = "location-history-row";
        const value = document.createElement("strong"); value.textContent = String(item.rawAdc ?? item.raw_adc ?? item.rawValue ?? "—") + " ADC";
        const date = document.createElement("span"); date.textContent = formatReadingTime(item.createdAt || item.timestamp);
        const device = devices.find(entry => entry.id === item.deviceId);
        const deviceLabel = document.createElement("small"); deviceLabel.textContent = device ? device.deviceId : "Unlinked device";
        row.append(value,date,deviceLabel); tableWrap.appendChild(row);
      });
    }
    historyPanel.appendChild(tableWrap);
    section.appendChild(historyPanel);

    const alertPanel = document.createElement("section");
    alertPanel.className = "panel location-detail-panel";
    const alertHeading = document.createElement("div"); alertHeading.className = "panel-heading";
    const alertTitle = document.createElement("div");
    const alertH = document.createElement("h2"); alertH.textContent = "Threshold exceedance history";
    const alertP = document.createElement("p"); alertP.textContent = "Alert events recorded for this location";
    alertTitle.append(alertH,alertP); alertHeading.appendChild(alertTitle); alertPanel.appendChild(alertHeading);
    if (!historyAlerts.length) {
      const empty = document.createElement("p"); empty.className = "dashboard-empty-text";
      empty.textContent = "No threshold alert records have been saved for this location in the selected time range.";
      alertPanel.appendChild(empty);
    } else {
      historyAlerts.slice(0,20).forEach(alert => {
        const row = document.createElement("div"); row.className = "location-history-row";
        const value = document.createElement("strong"); value.textContent = Number.isFinite(Number(alert.rawAdc)) ? alert.rawAdc + " ADC" : "Reading unavailable";
        const date = document.createElement("span"); date.textContent = formatAlertTime(alert.createdAt);
        const state = document.createElement("small"); state.textContent = (alert.status || "open").toUpperCase() + " · " + Number(alert.warningCount || 0) + " warnings";
        row.append(value,date,state); alertPanel.appendChild(row);
      });
    }
    const alertNote = document.createElement("p"); alertNote.className = "location-detail-note";
    alertNote.textContent = "This list reflects saved alert records. A numeric sound threshold is not displayed because the current LM393 prototype is not calibrated in dB(A).";
    alertPanel.appendChild(alertNote);
    section.appendChild(alertPanel);
    return section;
  }

  function renderLocationDetailPages() {
    const container = document.getElementById("locationDetailPages");
    if (!container) return;
    container.innerHTML = "";
    cachedLocations.forEach(location => container.appendChild(makeLocationDetailSection(location)));

    // Firestore creates room pages after the initial URL hash is processed.
    // Reveal and scroll to a directly linked classroom once its page exists.
    const targetId = decodeURIComponent((window.location.hash || "").slice(1));
    const target = targetId.startsWith("location-") ? document.getElementById(targetId) : null;
    if (target && target.classList.contains("location-detail-page")) {
      target.style.display = "block";
      window.setTimeout(() => target.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
    }
  }

  function connectLocations() {
    if (!window.NoiseMap || !window.NoiseMap.configured) return;
    if (locationStatus) locationStatus.textContent = "Loading locations from Firestore…";
    setLoadingTimeout(locationStatus, "Loading locations from Firestore…", "Locations could not be confirmed yet. Check your connection or Firestore permissions.");
    if (locationUnsubscribe) locationUnsubscribe();
    locationUnsubscribe = window.NoiseMap.subscribeLocations(locations => {
      cachedLocations = locations;
      populateHistoryLocationFilter(locations);
      populateMapCoordinateLocations(locations);
      updateAudioMonitorFromObservations(cachedObservations);
      populateLiveMonitoringLocations(locations);
      renderLiveMonitoring();
      populateRecordLocationSelects(locations);
      renderLocations(locations);
      renderLocationDetailPages();
      renderCampusFloorplan();
      renderDashboard();
      if (locationStatus) locationStatus.textContent = locations.length
        ? "Live Firestore data · " + locations.length + " location(s)"
        : "Connected to Firestore · no location records yet";
    }, error => {
      console.error("Could not load locations:", error);
      if (locationStatus) locationStatus.textContent = "Could not load locations. Check Firestore rules and connection.";
    });
  }

  if (window.NoiseMap && window.NoiseMap.configured) {
    connectVisitorCounter();
    connectLocations();
    connectDevices();
    connectObservations();
    window.NoiseMap.onAuthStateChanged(async user => {
      currentUser = user;
      let isEditor = false;
      if (user) {
        try {
          isEditor = await window.NoiseMap.isTeamMember(user.uid);
        } catch (error) {
          console.error("Could not verify team membership:", error);
        }
      }
      showWorkspace(user, isEditor);
      updateAudioMonitorFromObservations(cachedObservations);
      if (isEditor) {
        connectAlerts();
        connectActions();
      } else {
        if (window.NoiseAudio) window.NoiseAudio.resetAll();
        if (alertUnsubscribe) { alertUnsubscribe(); alertUnsubscribe = null; }
        if (actionUnsubscribe) { actionUnsubscribe(); actionUnsubscribe = null; }
        cachedAlerts = [];
        cachedActions = [];
        renderAlerts([]);
        renderActions([]);
      }
    });
  } else {
    showWorkspace(null, false);
    if (locationStatus) locationStatus.textContent = "Firebase is not configured.";
  }


  function formatAlertTime(value) {
    if (!value) return "Time pending";
    const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
    if (Number.isNaN(date.getTime())) return "Time unavailable";
    return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
  }

  function formatReadingTime(value) {
    if (!value) return "Time pending";
    const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
    if (Number.isNaN(date.getTime())) return "Time unavailable";
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    }).format(date);
  }

  function renderAlerts(alerts) {
    if (!alertList) return;
    alertList.innerHTML = "";
    if (alertsEmpty) alertsEmpty.hidden = alerts.length > 0;
    alerts.forEach(alert => {
      const card = document.createElement("article");
      card.className = "staff-alert-card" + (alert.status === "resolved" ? " is-resolved" : "");
      const top = document.createElement("div");
      top.className = "staff-alert-top";
      const heading = document.createElement("div");
      const name = document.createElement("h3");
      name.textContent = alert.classroomName || "Unknown classroom";
      const time = document.createElement("p");
      time.textContent = formatAlertTime(alert.createdAt);
      heading.append(name, time);
      const status = document.createElement("span");
      status.className = "staff-alert-status " + (alert.status || "open");
      status.textContent = alert.status === "acknowledged" ? "Acknowledged" : alert.status === "resolved" ? "Resolved" : "Needs attention";
      top.append(heading, status);
      const detail = document.createElement("p");
      detail.className = "staff-alert-detail";
      if (alert.source === "web_audio_threshold") {
        detail.textContent = "Sustained raw ADC threshold event · " +
          Number(alert.triggerDurationSeconds || 5) + " seconds · trigger " +
          (Number.isFinite(Number(alert.thresholdAdc)) ? alert.thresholdAdc + " ADC" : "threshold unavailable") +
          " · latest " + (Number.isFinite(Number(alert.rawAdc)) ? alert.rawAdc + " ADC" : "reading unavailable") +
          " · browser monitor";
      } else {
        detail.textContent = "Noise remained high after " + Number(alert.warningCount || 3) + " warnings · Raw sensor reading: " +
          (Number.isFinite(Number(alert.rawAdc)) ? alert.rawAdc + " ADC" : "not recorded") +
          "";
      }
      card.append(top, detail);
      if (canEditAlerts) {
        const actions = document.createElement("div");
        actions.className = "staff-alert-actions";
        if (alert.status !== "resolved") {
          if (alert.status !== "acknowledged") {
            const acknowledge = document.createElement("button");
            acknowledge.type = "button";
            acknowledge.textContent = "Acknowledge";
            acknowledge.addEventListener("click", () => changeAlertStatus(alert.id, "acknowledged", acknowledge));
            actions.appendChild(acknowledge);
          }
          const resolve = document.createElement("button");
          resolve.type = "button";
          resolve.className = "resolve-alert-button";
          resolve.textContent = "Mark resolved";
          resolve.addEventListener("click", () => changeAlertStatus(alert.id, "resolved", resolve));
          actions.appendChild(resolve);
        }

        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className = "location-delete-button";
        deleteButton.textContent = "Delete alert";
        deleteButton.addEventListener("click", async () => {
          const confirmed = window.confirm(
            'Permanently delete the alert for "' + (alert.classroomName || "this classroom") + '"? This will remove only this alert record.'
          );
          if (!confirmed) return;
          deleteButton.disabled = true;
          deleteButton.textContent = "Deleting…";
          try {
            await window.NoiseMap.deleteAlert(alert.id);
          } catch (error) {
            console.error("Could not delete alert:", error);
            window.alert(error.code === "permission-denied"
              ? "Permission denied. Check your Team Fearless membership and Firestore alerts rule."
              : "Could not delete this alert. Please try again.");
            deleteButton.disabled = false;
            deleteButton.textContent = "Delete alert";
          }
        });
        actions.appendChild(deleteButton);
        card.appendChild(actions);
      }
      alertList.appendChild(card);
    });
  }

  async function changeAlertStatus(id, status, button) {
    if (!canEditAlerts || !window.NoiseMap) return;
    button.disabled = true;
    try {
      await window.NoiseMap.updateAlertStatus(id, status);
    } catch (error) {
      console.error("Could not update alert:", error);
      window.alert("Could not update this alert. Check your team permissions and Firestore rules.");
      button.disabled = false;
    }
  }

  function connectAlerts() {
    if (!canManageRecords || !window.NoiseMap || !window.NoiseMap.configured || !alertList) return;
    if (alertStatusLine) alertStatusLine.textContent = "Loading staffroom alerts…";
    setLoadingTimeout(alertStatusLine, "Loading staffroom alerts…", "Alerts are taking too long to load. Sign in with an authorised team account or check the connection.");
    if (alertUnsubscribe) alertUnsubscribe();
    alertUnsubscribe = window.NoiseMap.subscribeAlerts(alerts => {
      cachedAlerts = alerts.filter(alert => alert.source !== "manual_test");
      renderAlerts(cachedAlerts);
      renderLocationDetailPages();
      renderDashboard();
      if (alertStatusLine) alertStatusLine.textContent = "Live dashboard · " + alerts.length + " alert record(s)";
    }, error => {
      console.error("Could not load staffroom alerts:", error);
      if (alertStatusLine) alertStatusLine.textContent = "Could not load alerts. Check the Firestore alerts rule.";
    });
  }

  const mapCoordinateForm = document.getElementById("mapCoordinateForm");
  const mapCoordinateSelect = document.getElementById("mapCoordinateLocation");
  function populateMapCoordinateLocations(locations) {
    if (!mapCoordinateSelect) return;
    const selected = mapCoordinateSelect.value;
    mapCoordinateSelect.innerHTML = '<option value="">Select a location</option>';
    locations.forEach(location => {
      const option = document.createElement("option");
      option.value = location.id;
      option.textContent = (location.name || "Unnamed location") + " · " + location.id;
      mapCoordinateSelect.appendChild(option);
    });
    if (locations.some(location => location.id === selected)) mapCoordinateSelect.value = selected;
  }
  if (mapCoordinateSelect) mapCoordinateSelect.addEventListener("change", () => {
    const location = cachedLocations.find(item => item.id === mapCoordinateSelect.value);
    if (!location) return;
    const lat = location.latitude ?? location.lat ?? "";
    const lon = location.longitude ?? location.lng ?? "";
    document.getElementById("mapLatitude").value = lat;
    document.getElementById("mapLongitude").value = lon;
  });
  if (mapCoordinateForm) mapCoordinateForm.addEventListener("submit", async event => {
    event.preventDefault();
    const message = document.getElementById("mapCoordinateMessage");
    const button = document.getElementById("saveMapCoordinates");
    const locationId = mapCoordinateSelect.value;
    const latitude = Number(document.getElementById("mapLatitude").value);
    const longitude = Number(document.getElementById("mapLongitude").value);
    if (!canManageRecords || !locationId) {
      if (message) message.textContent = "Sign in as an authorised Team Fearless member and select a location.";
      return;
    }
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      if (message) message.textContent = "Enter valid latitude and longitude values.";
      return;
    }
    if (button) { button.disabled = true; button.textContent = "Saving…"; }
    if (message) message.textContent = "";
    try {
      await window.NoiseMap.updateLocationCoordinates(locationId, latitude, longitude);
      if (message) message.textContent = "Coordinates saved. This location is now available on the Pune map.";
    } catch (error) {
      console.error("Could not save map coordinates:", error);
      if (message) message.textContent = error.code === "permission-denied"
        ? "Permission denied. Check the authorised team account and Firestore rules."
        : "Could not save coordinates. Please try again.";
    } finally {
      if (button) { button.disabled = false; button.textContent = "Save map coordinates"; }
    }
  });

  if (locationForm) {
    locationForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (!canEditLocations) {
        if (locationFormMessage) locationFormMessage.textContent = "Sign in with an authorised team account first.";
        return;
      }
      const name = document.getElementById("locationName").value.trim();
      const description = document.getElementById("locationDescription").value.trim();
      const status = document.getElementById("locationState").value;
      if (!name) return;
      if (locationSubmit) {
        locationSubmit.disabled = true;
        locationSubmit.textContent = "Saving…";
      }
      if (locationFormMessage) locationFormMessage.textContent = "";
      try {
        await window.NoiseMap.addLocation({ name, description, status });
        locationForm.reset();
        if (locationFormMessage) locationFormMessage.textContent = "Location saved to Firestore.";
      } catch (error) {
        console.error("Could not save location:", error);
        if (locationFormMessage) locationFormMessage.textContent =
          error.code === "permission-denied"
            ? "Permission denied. Check that this account's UID is in teamMembers."
            : "Could not save the location. Please try again.";
      } finally {
        if (locationSubmit) {
          locationSubmit.disabled = false;
          locationSubmit.textContent = "Add location";
        }
      }
    });
  }


  function populateRecordLocationSelects(locations) {
    ["deviceLocation"].forEach(id => {
      const select = document.getElementById(id);
      if (!select) return;
      const previous = select.value;
      select.innerHTML = '<option value="">Select a location</option>';
      locations.forEach(location => {
        const option = document.createElement("option");
        option.value = location.id;
        option.textContent = location.name || "Unnamed location";
        select.appendChild(option);
      });
      if (previous && locations.some(location => location.id === previous)) select.value = previous;
    });
  }

  function recordCard(title, description, meta, collection, id) {
    const card = document.createElement("article");
    card.className = "firestore-location-card";
    const details = document.createElement("div");
    details.className = "firestore-location-details";
    const heading = document.createElement("h3");
    heading.textContent = title;
    const body = document.createElement("p");
    body.textContent = description || "No additional details.";
    const foot = document.createElement("p");
    foot.textContent = meta || "";
    details.append(heading, body, foot);
    card.appendChild(details);
    if (canManageRecords) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "location-delete-button";
      button.textContent = "Delete";
      button.addEventListener("click", async () => {
        if (!window.confirm("Permanently delete this " + collection + " record? This cannot be undone.")) return;
        button.disabled = true;
        button.textContent = "Deleting…";
        try {
          await window.NoiseMap["delete" + collection](id);
        } catch (error) {
          console.error("Could not delete " + collection + " record:", error);
          window.alert(error.code === "permission-denied"
            ? "Permission denied. Sign in with an authorised Team Fearless account and check the Firestore rules."
            : "Could not delete this record. Please try again.");
          button.disabled = false;
          button.textContent = "Delete";
        }
      });
      card.appendChild(button);
    }
    return card;
  }

  function getDeviceHeartbeatState(device, now = Date.now()) {
    if (device && String(device.connectionStatus || "").toLowerCase() === "planned") {
      return { online: false, label: "Planned", detail: "Device is registered but not activated yet" };
    }
    const value = device && (device.lastHeartbeatAt || device.lastSeen);
    if (!value) {
      return { online: false, label: "Offline", detail: "No heartbeat received yet" };
    }
    const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
    if (Number.isNaN(date.getTime())) {
      return { online: false, label: "Offline", detail: "Heartbeat timestamp unavailable" };
    }
    const ageMs = now - date.getTime();
    if (ageMs < 0) {
      return { online: false, label: "Offline", detail: "Heartbeat timestamp is in the future" };
    }
    const ageSeconds = Math.floor(ageMs / 1000);
    const ageText = ageSeconds < 60 ? ageSeconds + " sec ago" :
      ageSeconds < 3600 ? Math.floor(ageSeconds / 60) + " min ago" :
      Math.floor(ageSeconds / 3600) + " hr ago";
    if (ageMs <= NM_HEARTBEAT_TIMEOUT_MS) {
      return { online: true, label: "Online", detail: "Last heartbeat: " + ageText, ageMs };
    }
    return { online: false, label: "Offline", detail: "Last heartbeat: " + ageText, ageMs };
  }

  // A location is Active only when an assigned device has a fresh heartbeat
  // AND has produced a recent, valid physical sensor observation.
  function getLocationLiveState(location, now = Date.now()) {
    const devices = cachedDevices.filter(device => deviceBelongsToLocation(device, location));
    if (!devices.length) return { active: false, label: "Offline", detail: "No active sensor data" };

    const activeDevice = devices.find(device => {
      if (!getDeviceHeartbeatState(device, now).online) return false;
      return cachedObservations.some(observation => {
        if (!isDisplayableObservation(observation)) return false;
        const belongsToDevice = observationMatchesDevice(observation, device);
        const belongsToLocation = locationIdentifierMatches(observation.locationId, location);
        if (!belongsToDevice && !belongsToLocation) return false;
        const raw = Number(observation.rawAdc ?? observation.raw_adc ?? observation.rawValue);
        if (!Number.isFinite(raw) || raw < 0 || raw > 1023) return false;
        const date = dashboardDate(observation.createdAt || observation.timestamp);
        return date && now - date.getTime() >= 0 && now - date.getTime() <= NM_HEARTBEAT_TIMEOUT_MS;
      });
    });
    return activeDevice
      ? { active: true, label: "Active", detail: "Device connected and sending recent readings" }
      : { active: false, label: "Offline", detail: "No recent sensor readings from a connected device" };
  }

  function renderDevices(devices) {
    const list = document.getElementById("deviceList");
    const empty = document.getElementById("deviceEmpty");
    const monitorGrid = document.getElementById("deviceMonitorGrid");
    const totalEl = document.getElementById("deviceTotal");
    const recentEl = document.getElementById("deviceRecent");
    const waitingEl = document.getElementById("deviceWaiting");
    const noteEl = document.getElementById("deviceMonitorNote");
    if (!list) return;
    list.innerHTML = "";
    if (empty) empty.hidden = devices.length > 0;
    if (monitorGrid) monitorGrid.innerHTML = "";
    let recentCount = 0;
    const now = Date.now();

    devices.forEach(device => {
      const location = cachedLocations.find(item => deviceBelongsToLocation(device, item));
      const latest = cachedObservations.filter(isDisplayableObservation).find(item => item.deviceId === device.id || item.deviceId === device.deviceId);
      const raw = latest ? (latest.rawAdc ?? latest.raw_adc ?? latest.rawValue) : null;
      const timeValue = latest && (latest.createdAt || latest.timestamp);
      const readingDate = timeValue
        ? (typeof timeValue.toDate === "function" ? timeValue.toDate() : new Date(timeValue))
        : null;
      const ageMs = readingDate && !Number.isNaN(readingDate.getTime()) ? now - readingDate.getTime() : Infinity;
      const heartbeat = getDeviceHeartbeatState(device, now);
      const isRecent = heartbeat.online;
      if (isRecent) recentCount++;
      const displayStatus = heartbeat.label;
      const displayDetail = heartbeat.detail;

      if (monitorGrid) {
        const card = document.createElement("article");
        card.className = "device-monitor-card";
        const top = document.createElement("div");
        top.className = "device-monitor-card-top";
        const name = document.createElement("h3");
        name.textContent = device.deviceId || "Unnamed device";
        const status = document.createElement("span");
        status.className = "device-monitor-status " + (isRecent ? "is-online" : "is-offline");
        status.textContent = displayStatus;
        top.append(name, status);
        const reading = document.createElement("div");
        reading.className = "device-monitor-reading";
        reading.textContent = raw === null || raw === undefined ? "—" : String(raw);
        const unit = document.createElement("span");
        unit.className = "device-monitor-unit";
        unit.textContent = "RAW ADC · 0–1023";
        const locationText = document.createElement("p");
        locationText.className = "device-monitor-meta";
        locationText.textContent = "Location: " + (location ? location.name : "Not linked");
        const lastSeen = document.createElement("p");
        lastSeen.className = "device-monitor-meta";
        lastSeen.textContent = "Last reading: " + (latest ? formatAlertTime(timeValue) : "No reading recorded");
        const heartbeatMeta = document.createElement("p");
        heartbeatMeta.className = "device-monitor-meta";
        heartbeatMeta.textContent = displayDetail;
        const hardware = document.createElement("p");
        hardware.className = "device-monitor-meta";
        hardware.textContent = "Hardware: " + (device.hardware || "Not specified");
        card.append(top, reading, unit, locationText, lastSeen, heartbeatMeta, hardware);
        monitorGrid.appendChild(card);
      }

      list.appendChild(recordCard(
        device.deviceId || "Unnamed device",
        device.hardware || "Hardware not specified",
        "Location: " + (location ? location.name : "Not linked") + " · Connection: " + displayStatus + " · " + displayDetail + " · Firestore document ID: " + device.id,
        "Device", device.id
      ));
    });

    if (totalEl) totalEl.textContent = String(devices.length);
    if (recentEl) recentEl.textContent = String(recentCount);
    if (waitingEl) waitingEl.textContent = String(devices.filter(device =>
      String(device.connectionStatus || "").toLowerCase() !== "planned"
    ).length - recentCount);
    if (noteEl) noteEl.textContent = devices.length
      ? "Online means an authenticated heartbeat reached the ingestion service within the last 60 seconds (allowing brief network delays). A missing or stale heartbeat is Offline. Last-reading time is shown separately. ADC values are raw readings, not dB/dB(A)."
      : "No devices are registered yet. Add a device below to begin tracking its connection status.";
  }

  function sameLocationId(first, second) {
    return first !== undefined && first !== null && second !== undefined && second !== null &&
      String(first).trim() === String(second).trim();
  }

  // A device can store a classroom number (such as "420") as its locationId,
  // while the matching Firestore location document has an auto-generated ID.
  function locationRoomCode(location) {
    if (!location) return null;
    const label = String(location.roomNumber || location.room || location.name || "");
    const match = label.match(/(?:^|[^0-9])(202|203|204|205|301|302|303|304|305|306|307|420|421)(?:[^0-9]|$)/);
    return match ? match[1] : null;
  }

  function locationIdentifierMatches(identifier, location) {
    return sameLocationId(identifier, location && location.id) ||
      sameLocationId(identifier, locationRoomCode(location));
  }

  function deviceBelongsToLocation(device, location) {
    return Boolean(device && location && locationIdentifierMatches(device.locationId, location));
  }

  function observationMatchesDevice(observation, device) {
    return Boolean(observation && device &&
      (observation.deviceId === device.id || observation.deviceId === device.deviceId));
  }


  function populateHistoryLocationFilter(locations) {
    const select = document.getElementById("historyLocationFilter");
    if (!select) return;
    const selected = select.value || "all";
    select.replaceChildren(new Option("All locations", "all"));
    locations.forEach(location => select.add(new Option(location.name || location.id, location.id)));
    select.value = locations.some(location => location.id === selected) ? selected : "all";
  }

  function renderObservations(observations) {
    const list = document.getElementById("observationList");
    const empty = document.getElementById("observationEmpty");
    if (!list) return;
    list.innerHTML = "";
    const visibleObservations = observations.filter(isDisplayableObservation);
    if (empty) empty.hidden = visibleObservations.length > 0;
    visibleObservations.forEach(observation => {
      const location = cachedLocations.find(item => item.id === observation.locationId);
      const device = cachedDevices.find(item => item.id === observation.deviceId);
      const raw = observation.rawAdc ?? observation.raw_adc ?? observation.rawValue;
      const dateValue = observation.createdAt || observation.timestamp;
      list.appendChild(recordCard(
        location ? location.name : "Observation record",
        "Raw reading: " + (raw === undefined ? "not recorded" : raw + " ADC") + " · Device: " + (device ? device.deviceId : (observation.deviceId || "Not linked")),
        "Recorded: " + formatReadingTime(dateValue),
        "Observation", observation.id
      ));
    });
  }

  function renderActions(actions) {
    const list = document.getElementById("actionList");
    const empty = document.getElementById("actionEmpty");
    if (!list) return;
    list.innerHTML = "";
    if (empty) empty.hidden = actions.length > 0;
    actions.forEach(action => {
      const automatic = action.source === "automatic_rule";
      const testAutomation = action.source === "manual_test_automation";
      const title = automatic
        ? "AUTOMATED RECOMMENDATION · " + (action.priority === "high" ? "HIGH PRIORITY" : "ACTION")
        : testAutomation
          ? "AUTOMATED TEST RECOMMENDATION · TEST ONLY"
          : "Action record";
      const description = action.recommendation || action.description || "Action record";
      const status = action.responseStatus || "not verified";
      const notification = automatic
        ? " · Notification: " + (action.notificationStatus === "in_app_alert_created" ? "In-app staff alert created; external delivery not configured" : "Not sent")
        : testAutomation
          ? " · Created automatically from a manual test alert; no external notification sent"
          : "";
      list.appendChild(recordCard(
        title,
        description + " · Responsible: " + (action.responsible || "Not assigned") + " · Status: " + status,
        "Action date: " + (action.actionDate || "Awaiting response") +
          (action.locationId ? " · Location: " + action.locationId : "") +
          (action.deviceId ? " · Device: " + action.deviceId : "") +
          notification +
          (action.evidenceUrl ? " · Evidence: " + action.evidenceUrl : ""),
        "Action", action.id
      ));
    });
  }

  // Re-evaluate heartbeat age every 5 seconds without extra Firestore reads/writes.
  // This refreshes the displayed age/status; the ESP8266 still controls actual heartbeat writes.
  window.setInterval(() => {
    renderDevices(cachedDevices);
    renderLocationDetailPages();
    renderCampusFloorplan();
    renderExploreMap();
    renderDashboard();
    renderLiveMonitoring();
  }, 5000);

  function connectDevices() {
    if (!window.NoiseMap || !window.NoiseMap.configured) return;
    deviceUnsubscribe = window.NoiseMap.subscribeDevices(items => {
      cachedDevices = items;
      updateAudioMonitorFromObservations(cachedObservations);
      renderDevices(items);
      renderObservations(cachedObservations);
      renderLocationDetailPages();
      renderCampusFloorplan();
      renderDashboard();
    }, error => console.error("Could not load devices:", error));
  }

  function connectObservations() {
    if (!window.NoiseMap || !window.NoiseMap.configured) return;
    const connection = document.getElementById("liveMonitorConnection");
    observationsConnectionReady = false;
    if (connection) connection.textContent = "Connecting to Firestore…";
    setLoadingTimeout(connection, "Connecting to Firestore…", "Firestore connection timed out. Check your connection and database permissions.");
    observationUnsubscribe = window.NoiseMap.subscribeObservations(items => {
      observationsConnectionReady = true;
      cachedObservations = items;
      updateAudioMonitorFromObservations(items);
      renderObservations(items);
      renderDevices(cachedDevices);
      renderLocationDetailPages();
      renderCampusFloorplan();
      renderDashboard();
    }, error => {
      console.error("Could not load observations:", error);
      if (connection) connection.textContent = error.code === "permission-denied"
        ? "Firestore access denied. Check the observations read rule."
        : "Could not connect to Firestore. Check your connection and configuration.";
    });
  }


  // Manual server refresh is available if a browser has held an old cached snapshot.
  const refreshLiveReadingsButton = document.getElementById("refreshLiveReadingsBtn");
  if (refreshLiveReadingsButton) {
    refreshLiveReadingsButton.addEventListener("click", async () => {
      if (!window.NoiseMap || !window.NoiseMap.configured) return;
      refreshLiveReadingsButton.disabled = true;
      refreshLiveReadingsButton.textContent = "Refreshing…";
      const refreshStatus = document.getElementById("liveRefreshStatus");
      if (refreshStatus) refreshStatus.textContent = "Contacting Firestore server…";
      try {
        const items = await window.NoiseMap.refreshObservations();
        cachedObservations = items;
        observationsConnectionReady = true;
        updateAudioMonitorFromObservations(items);
        renderObservations(items);
        renderDevices(cachedDevices);
        renderLocationDetailPages();
        renderCampusFloorplan();
        renderDashboard();
        if (refreshStatus) refreshStatus.textContent =
          "Server updated · " + items.length + " recent observations";
      } catch (error) {
        console.error("Could not refresh observations from Firestore:", error);
        if (refreshStatus) {
          const code = error && error.code ? String(error.code) : "unknown";
          const detail = error && error.message ? String(error.message) : "No error details returned";
          refreshStatus.textContent = "Refresh failed (" + code + ") · " + detail.slice(0, 180);
        }
      } finally {
        refreshLiveReadingsButton.disabled = false;
        refreshLiveReadingsButton.textContent = "↻ Refresh readings";
      }
    });
  }

  function connectActions() {
    if (!canManageRecords || !window.NoiseMap || !window.NoiseMap.configured) return;
    actionUnsubscribe = window.NoiseMap.subscribeActions(items => {
      cachedActions = items;
      renderActions(items);
    }, error => console.error("Could not load actions:", error));
  }

  function wireRecordForm(formId, submitId, submitLabel, createMethod, collectData, successMessage) {
    const form = document.getElementById(formId);
    if (!form) return;
    const button = document.getElementById(submitId);
    const message = document.getElementById(formId + "Message");
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!canManageRecords) {
        if (message) message.textContent = "Sign in with an authorised Team Fearless account first.";
        return;
      }
      if (button) { button.disabled = true; button.textContent = "Saving…"; }
      if (message) message.textContent = "";
      try {
        await window.NoiseMap[createMethod](collectData());
        form.reset();
        if (message) message.textContent = successMessage;
      } catch (error) {
        console.error("Could not save record:", error);
        if (message) message.textContent = error.code === "permission-denied"
          ? "Permission denied. Check Team Fearless membership and Firestore rules."
          : "Could not save this record. Please try again.";
      } finally {
        if (button) { button.disabled = false; button.textContent = submitLabel; }
      }
    });
  }

  wireRecordForm("deviceForm", "deviceSubmit", "Add device", "addDevice", () => ({
    deviceId: document.getElementById("deviceId").value.trim(),
    locationId: document.getElementById("deviceLocation").value,
    hardware: document.getElementById("deviceHardware").value.trim(),
    connectionStatus: document.getElementById("deviceStatus").value
  }), "Device added to NoiseMap.");

  wireRecordForm("actionForm", "actionSubmit", "Add action", "addAction", () => ({
    description: document.getElementById("actionDescription").value.trim(),
    actionDate: document.getElementById("actionDate").value || null,
    responsible: document.getElementById("actionResponsible").value.trim(),
    responseStatus: document.getElementById("actionStatus").value,
    evidenceUrl: document.getElementById("actionEvidence").value.trim()
  }), "Action added to the tracker.");

  if (loginForm) {
    loginForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (!window.NoiseMap || !window.NoiseMap.configured) {
        showLogin("Firebase is not available. Please refresh and try again.");
        return;
      }
      const email = document.getElementById("loginEmail").value.trim();
      const password = document.getElementById("loginPassword").value;
      if (loginButton) {
        loginButton.disabled = true;
        loginButton.textContent = "Signing in…";
      }
      if (authMessage) authMessage.textContent = "";
      try {
        await window.NoiseMap.signIn(email, password);
      } catch (error) {
        const messages = {
          "auth/invalid-email": "Please enter a valid email address.",
          "auth/user-disabled": "This account has been disabled. Contact the administrator.",
          "auth/user-not-found": "No authorised account was found for this email.",
          "auth/wrong-password": "Incorrect password. Please try again.",
          "auth/invalid-credential": "Email or password is incorrect. Please try again.",
          "auth/too-many-requests": "Too many attempts. Wait a little and try again.",
          "auth/unauthorized-domain": "This website domain is not authorised in Firebase Authentication settings."
        };
        if (authMessage) authMessage.textContent = messages[error.code] || "Sign-in failed. Check your details and try again.";
      } finally {
        if (loginButton) {
          loginButton.disabled = false;
          loginButton.textContent = "Sign in to NoiseMap";
        }
      }
    });
  }

  if (signOutButton) {
    signOutButton.addEventListener("click", async () => {
      try {
        await window.NoiseMap.signOut();
      } catch (error) {
        window.alert("Could not sign out. Please try again.");
      }
    });
  }

  const historyExportButton = document.getElementById("exportHistoryCsvBtn");
  if (historyExportButton) {
    historyExportButton.addEventListener("click", () => {
      const locationFilter = document.getElementById("historyLocationFilter");
      const rangeFilter = document.getElementById("historyRangeFilter");
      if (!window.NoiseExporter) {
        const status = document.getElementById("exportStatus");
        if (status) status.textContent = "CSV export module is unavailable. Refresh the page.";
        return;
      }
      window.NoiseExporter.exportDataset(
        cachedObservations,
        cachedDevices,
        cachedLocations,
        locationFilter ? locationFilter.value : "all",
        rangeFilter ? rangeFilter.value : "7"
      );
    });
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./service-worker.js").catch(error =>
        console.warn("NoiseMap offline app shell could not be registered:", error));
    });
  }

  // Persistent light/dark appearance preference (visual-only; no Firebase changes).
  const themeToggle = document.getElementById("themeToggle");
  const savedTheme = (() => { try { return localStorage.getItem("noisemap-theme"); } catch (_) { return null; } })();
  function applyTheme(theme) {
    const dark = theme === "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    if (themeToggle) {
      themeToggle.textContent = dark ? "☀ Light mode" : "☾ Dark mode";
      themeToggle.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
      themeToggle.setAttribute("aria-pressed", dark ? "true" : "false");
    }
  }
  applyTheme(savedTheme === "dark" ? "dark" : "light");
  if (themeToggle) themeToggle.addEventListener("click", () => {
    const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(nextTheme);
    try { localStorage.setItem("noisemap-theme", nextTheme); } catch (_) {}
  });

  const dateLabel = document.getElementById("todayLabel");
  if (dateLabel) {
    dateLabel.textContent = new Intl.DateTimeFormat("en-IN", {
      weekday: "short", day: "numeric", month: "short", year: "numeric"
    }).format(new Date());
  }

  const links = document.querySelectorAll(".nav-link");
  const pageName = document.getElementById("pageName");
  const menuButton = document.getElementById("menuButton");
  const sidebar = document.getElementById("sidebar");
  function setActive() {
    const id = (location.hash || "#overview").slice(1);
    const pageId = id.startsWith("location-") ? "locations" : id;
    if ((pageId === "alerts" || pageId === "actions") && !canManageRecords) {
      if (location.hash !== "#overview") location.hash = "#overview";
      return;
    }
    links.forEach(link => {
      const active = link.dataset.page === pageId;
      link.classList.toggle("active", active);
      if (active && pageName) pageName.textContent = link.textContent.trim();
    });
    if (sidebar) sidebar.classList.remove("open");
  }
  links.forEach(link => link.addEventListener("click", () => setTimeout(setActive, 0)));
  window.addEventListener("hashchange", setActive);
  if (menuButton && sidebar) menuButton.addEventListener("click", () => sidebar.classList.toggle("open"));
  setActive();
})();