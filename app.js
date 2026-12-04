/* -------------------------------------------------------------
 * Student Success Center Digital Timesheet - Redesigned SaaS Logic
 * ------------------------------------------------------------- */

// Redesigned Application State
let timesheetState = {
  employeeName: '',
  employeeEmail: '',
  tutorId: '',
  periodStart: '',
  periodEnd: '',
  weeks: [], // Array of weeks, each containing Mon-Sat working days (Sundays excluded) within the reporting period
  entriesByDate: {}, // Preserved daily entries keyed by YYYY-MM-DD so date range changes retain matching hours
  signatures: {
    employee: '',
    supervisor: '',
    payroll: ''
  },
  signatureDates: {
    employee: '',
    supervisor: '',
    payroll: ''
  },
  isSubmitted: false,
  stagingMode: null,
  sourceArchiveKey: null
};

// Persistent Tutor Profile Storage Keys (kept across all entries & browser sessions)
const TUTOR_STORAGE_KEYS = {
  EMAIL: 'ssc_tutor_email',
  NAME: 'ssc_tutor_name',
  ID: 'ssc_tutor_id'
};

function getSavedTutorProfile() {
  return {
    email: localStorage.getItem(TUTOR_STORAGE_KEYS.EMAIL) || '',
    name: localStorage.getItem(TUTOR_STORAGE_KEYS.NAME) || '',
    id: localStorage.getItem(TUTOR_STORAGE_KEYS.ID) || ''
  };
}

function saveTutorEmail(email) {
  if (!email) return;
  const trimmed = email.trim();
  if (trimmed) {
    localStorage.setItem(TUTOR_STORAGE_KEYS.EMAIL, trimmed);
    timesheetState.employeeEmail = trimmed;

    // Sync input fields if present
    const empEmailInput = document.getElementById('emp-email');
    if (empEmailInput && empEmailInput.value !== trimmed) {
      empEmailInput.value = trimmed;
    }
    const modalEmailInput = document.getElementById('modal-tutor-email');
    if (modalEmailInput && modalEmailInput.value !== trimmed) {
      modalEmailInput.value = trimmed;
    }
    const badge = document.getElementById('modal-email-status-badge');
    if (badge) {
      badge.style.display = 'inline-block';
    }
  }
}

// Global HTML escape helper
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const WEEKDAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_NAMES_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
let currentWeekIndex = 0;

function parseLocalDate(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (y < 1900 || y > 2100) return null;
  const date = new Date(y, m - 1, d);
  if (
    date.getFullYear() !== y ||
    date.getMonth() !== m - 1 ||
    date.getDate() !== d
  ) {
    return null;
  }
  return date;
}

function toISODate(date) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getMondayKey(date) {
  const dow = date.getDay();
  const offset = dow === 0 ? -6 : -(dow - 1);
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  return toISODate(monday);
}

function getCurrentMonthPeriod() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const lastDay = new Date(year, month, 0).getDate();
  const pad = n => String(n).padStart(2, '0');
  return {
    start: `${year}-${pad(month)}-01`,
    end: `${year}-${pad(month)}-${pad(lastDay)}`
  };
}

function hasDayEntryData(day) {
  return Boolean(
    day &&
    (
      day.in1 ||
      day.out1 ||
      day.in2 ||
      day.out2 ||
      (Number(day.hours) || 0) > 0 ||
      day.studentName ||
      day.studentId ||
      day.assignment ||
      day.notes
    )
  );
}

function normalizeIsoDateString(dateStr) {
  if (!dateStr) return '';
  if (parseLocalDate(dateStr)) return dateStr;
  const slashMatch = String(dateStr).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (slashMatch) {
    const candidate = `${slashMatch[3]}-${slashMatch[1]}-${slashMatch[2]}`;
    if (parseLocalDate(candidate)) return candidate;
  }
  return '';
}

function syncDayToEntriesMap(day) {
  if (!day || !day.date) return;
  const normalizedDate = normalizeIsoDateString(day.date);
  if (!normalizedDate) return;
  day.date = normalizedDate;
  if (!timesheetState.entriesByDate || typeof timesheetState.entriesByDate !== 'object') {
    timesheetState.entriesByDate = {};
  }
  if (hasDayEntryData(day)) {
    timesheetState.entriesByDate[normalizedDate] = {
      in1: day.in1 || '',
      out1: day.out1 || '',
      in2: day.in2 || '',
      out2: day.out2 || '',
      hours: Number(day.hours) || 0,
      studentName: day.studentName || '',
      studentId: day.studentId || '',
      assignment: day.assignment || '',
      notes: day.notes || ''
    };
  } else {
    delete timesheetState.entriesByDate[normalizedDate];
  }
}

function syncEntriesMapFromWeeks(options = {}) {
  if (!timesheetState.entriesByDate || typeof timesheetState.entriesByDate !== 'object') {
    timesheetState.entriesByDate = {};
  }
  const activeDates = new Set();
  if (Array.isArray(timesheetState.weeks)) {
    timesheetState.weeks.forEach(week => {
      if (!Array.isArray(week)) return;
      week.forEach(day => {
        syncDayToEntriesMap(day);
        if (day && day.date) activeDates.add(day.date);
      });
    });
  }
  if (options.pruneOutOfRange) {
    Object.keys(timesheetState.entriesByDate).forEach(dateKey => {
      if (!activeDates.has(dateKey)) {
        delete timesheetState.entriesByDate[dateKey];
      }
    });
  }
}

function createDayEntry(dateObj, savedEntry) {
  const dow = dateObj.getDay();
  const isoDate = toISODate(dateObj);
  const in1 = savedEntry?.in1 || '';
  const out1 = savedEntry?.out1 || '';
  const in2 = savedEntry?.in2 || '';
  const out2 = savedEntry?.out2 || '';

  let hours = 0;
  if ((in1 && out1) || (in2 && out2)) {
    const p1 = getHoursDiff(in1, out1);
    const p2 = getHoursDiff(in2, out2);
    hours = parseFloat((p1 + p2).toFixed(2));
  } else if (savedEntry && typeof savedEntry.hours === 'number' && !isNaN(savedEntry.hours)) {
    hours = parseFloat(savedEntry.hours.toFixed(2));
  }

  return {
    dayName: WEEKDAY_NAMES_SHORT[dow],
    dayNameFull: WEEKDAY_NAMES_FULL[dow],
    date: isoDate,
    in1,
    out1,
    in2,
    out2,
    hours,
    studentName: savedEntry?.studentName || '',
    studentId: savedEntry?.studentId || '',
    assignment: savedEntry?.assignment || '',
    notes: savedEntry?.notes || ''
  };
}

function generateWeeksForPeriod(startStr, endStr, entriesByDate) {
  const startDate = parseLocalDate(startStr);
  const endDate = parseLocalDate(endStr);
  if (!startDate || !endDate || endDate < startDate) {
    return [];
  }

  const weeks = [];
  let currentWeek = null;
  let currentWeekKey = null;
  const cursor = new Date(startDate);

  while (cursor <= endDate) {
    const dow = cursor.getDay();
    // Working days only (Mon=1 .. Sat=6, Sundays excluded)
    if (dow >= 1 && dow <= 6) {
      const weekKey = getMondayKey(cursor);
      if (weekKey !== currentWeekKey) {
        currentWeek = [];
        weeks.push(currentWeek);
        currentWeekKey = weekKey;
      }
      const isoDate = toISODate(cursor);
      const savedEntry = entriesByDate ? entriesByDate[isoDate] : null;
      currentWeek.push(createDayEntry(cursor, savedEntry));
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return weeks;
}

function initDefaultReportingPeriod() {
  const { start, end } = getCurrentMonthPeriod();
  const startInput = document.getElementById('period-start');
  const endInput = document.getElementById('period-end');
  if (startInput) startInput.value = start;
  if (endInput) endInput.value = end;
  timesheetState.periodStart = start;
  timesheetState.periodEnd = end;
  syncTimesheetWithPeriod();
}

function createEmptyWeek() {
  const days = [];
  for (let dow = 1; dow <= 6; dow++) {
    days.push({
      dayName: WEEKDAY_NAMES_SHORT[dow],
      dayNameFull: WEEKDAY_NAMES_FULL[dow],
      date: '',
      in1: '',
      out1: '',
      in2: '',
      out2: '',
      hours: 0.00,
      studentName: '',
      studentId: '',
      assignment: '',
      notes: ''
    });
  }
  return days;
}

// -------------------------------------------------------------
// Auto-calculation Handlers
// -------------------------------------------------------------

function getHoursDiff(inTime, outTime, rowIdForWarning) {
  if (!inTime || !outTime) return 0;
  
  const [inHour, inMin] = inTime.split(':').map(Number);
  const [outHour, outMin] = outTime.split(':').map(Number);
  
  const inTotalMin = inHour * 60 + inMin;
  const outTotalMin = outHour * 60 + outMin;
  
  if (outTotalMin < inTotalMin) {
    if (rowIdForWarning) {
      alert(`Shift error in ${rowIdForWarning}: Out time cannot precede In time.`);
    }
    return 0;
  }
  
  return (outTotalMin - inTotalMin) / 60;
}

function updateDailyHours(weekIndex, dayIndex) {
  const week = timesheetState.weeks[weekIndex];
  if (!week || !week[dayIndex]) return;
  const day = week[dayIndex];
  const rowLabel = `Week ${weekIndex + 1} - ${day.dayNameFull}`;
  
  const period1 = getHoursDiff(day.in1, day.out1, rowLabel);
  const period2 = getHoursDiff(day.in2, day.out2, rowLabel);
  
  day.hours = parseFloat((period1 + period2).toFixed(2));
  syncDayToEntriesMap(day);
  
  // Recalculate and update UI labels
  recalculateTotals();
  if (typeof buildPrintLayout === 'function') {
    buildPrintLayout();
  }
}

function recalculateTotals() {
  let periodTotal = 0;
  
  if (timesheetState.weeks.length === 0) {
    const weekFooterVal = document.getElementById('week-total-value');
    if (weekFooterVal) {
      weekFooterVal.innerText = '0.0 Hours';
    }
  }

  timesheetState.weeks.forEach((week, wIdx) => {
    let weekTotal = 0;
    week.forEach(day => {
      weekTotal += (Number(day.hours) || 0);
    });
    
    periodTotal += weekTotal;
    
    // Update summary tab badge
    const tabEl = document.getElementById(`tab-week-${wIdx}`);
    if (tabEl) {
      const badge = tabEl.querySelector('.tab-hours-badge');
      if (badge) badge.innerText = `${weekTotal.toFixed(1)}h`;
    }

    // Update week footer total if this is the active week
    if (currentWeekIndex === wIdx) {
      const weekFooterVal = document.getElementById('week-total-value');
      if (weekFooterVal) {
        weekFooterVal.innerText = `${weekTotal.toFixed(1)} Hours`;
      }
      const weeklyTotalCellDisplay = document.getElementById('weekly-total-display-value');
      if (weeklyTotalCellDisplay) {
        weeklyTotalCellDisplay.innerText = weekTotal.toFixed(1);
      }
    }
  });
  
  // Update final period hours
  const totalEl = document.getElementById('summary-total-hours');
  if (totalEl) {
    totalEl.innerHTML = `${periodTotal.toFixed(1)} <span style="font-size: 0.875rem; font-weight: 700; color: var(--text-medium);">Hours</span>`;
  }
}

function formatDateString(dateStr) {
  if (!dateStr) return 'MM/DD/YYYY';
  const [y, m, d] = dateStr.split('-');
  return `${m}/${d}/${y}`;
}

function formatDisplayDate(dateStr) {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const y = parts[0];
    const m = parseInt(parts[1], 10) - 1;
    const d = parseInt(parts[2], 10);
    if (!isNaN(m) && !isNaN(d) && months[m]) {
      return `${months[m]} ${d}, ${y}`;
    }
  }
  return formatDateString(dateStr);
}

function formatTime12Hour(timeStr) {
  if (!timeStr) return '';
  const parts = timeStr.split(':');
  if (parts.length < 2) return timeStr;
  let hour = parseInt(parts[0], 10);
  const min = parts[1];
  if (isNaN(hour)) return timeStr;
  const ampm = hour >= 12 ? 'PM' : 'AM';
  hour = hour % 12;
  if (hour === 0) hour = 12;
  return `${hour}:${min} ${ampm}`;
}

// Synchronize weeks, dates, and table directly from Reporting Period selectors
function syncTimesheetWithPeriod(options = {}) {
  const startInput = document.getElementById('period-start');
  const endInput = document.getElementById('period-end');
  const startVal = startInput ? startInput.value : (timesheetState.periodStart || '');
  const endVal = endInput ? endInput.value : (timesheetState.periodEnd || '');

  timesheetState.periodStart = startVal;
  timesheetState.periodEnd = endVal;

  // Preserve any existing working hours/session data before regenerating weeks
  syncEntriesMapFromWeeks();

  // Remember active week's calendar week key so changing end date keeps user on same week when possible
  let activeWeekKey = null;
  if (!options.resetWeekIndex && timesheetState.weeks[currentWeekIndex] && timesheetState.weeks[currentWeekIndex][0]?.date) {
    const firstDateObj = parseLocalDate(timesheetState.weeks[currentWeekIndex][0].date);
    if (firstDateObj) {
      activeWeekKey = getMondayKey(firstDateObj);
    }
  }

  timesheetState.weeks = generateWeeksForPeriod(startVal, endVal, timesheetState.entriesByDate);

  if (timesheetState.weeks.length === 0 || options.resetWeekIndex) {
    currentWeekIndex = 0;
  } else if (options.selectLastWeek) {
    currentWeekIndex = timesheetState.weeks.length - 1;
  } else if (activeWeekKey) {
    const matchingIdx = timesheetState.weeks.findIndex(w => {
      const d = w[0]?.date ? parseLocalDate(w[0].date) : null;
      return d && getMondayKey(d) === activeWeekKey;
    });
    currentWeekIndex = matchingIdx >= 0
      ? matchingIdx
      : Math.min(currentWeekIndex, timesheetState.weeks.length - 1);
  } else {
    currentWeekIndex = Math.min(currentWeekIndex, timesheetState.weeks.length - 1);
  }

  renderWeekTabs();
  renderDailyRows();
  recalculateTotals();
  updateWeekStartDateField();
  updateReportingPeriodDisplay();

  if (typeof buildPrintLayout === 'function') {
    buildPrintLayout();
  }
}

function updateWeekStartDateField() {
  const activeWeek = timesheetState.weeks[currentWeekIndex];
  const weekStartEl = document.getElementById('week-start-date-display');
  if (!weekStartEl) return;

  if (activeWeek && activeWeek.length > 0) {
    const firstDate = activeWeek[0].date ? formatDateString(activeWeek[0].date) : '';
    const lastDate = activeWeek[activeWeek.length - 1].date ? formatDateString(activeWeek[activeWeek.length - 1].date) : '';
    if (firstDate && lastDate && firstDate !== lastDate) {
      weekStartEl.innerText = `${firstDate} – ${lastDate}`;
    } else if (firstDate) {
      weekStartEl.innerText = firstDate;
    } else {
      weekStartEl.innerText = 'MM/DD/YYYY';
    }
  } else {
    weekStartEl.innerText = 'MM/DD/YYYY';
  }
}

function updateReportingPeriodDisplay() {
  const start = document.getElementById('period-start')?.value || '';
  const end = document.getElementById('period-end')?.value || '';
  const display = document.getElementById('reporting-period-display');
  const periodLabel = document.getElementById('total-hours-period-label');
  
  if (start && end) {
    const formattedRange = `${formatDateString(start)} – ${formatDateString(end)}`;
    if (display) display.textContent = formattedRange;
    if (periodLabel) periodLabel.textContent = formattedRange;
  } else {
    if (display) display.textContent = 'MM/DD/YYYY';
    if (periodLabel) periodLabel.textContent = 'this period';
  }
}

// -------------------------------------------------------------
// Rendering rows and tabs
// -------------------------------------------------------------

function deleteWeek(wIdx) {
  if (timesheetState.weeks.length <= 1) return;
  
  const removedWeek = timesheetState.weeks[wIdx];
  const weekTotal = removedWeek.reduce((sum, d) => sum + (Number(d.hours) || 0), 0);
  if (weekTotal > 0) {
    if (!confirm(`Week ${wIdx + 1} has ${weekTotal.toFixed(1)} recorded hours. Are you sure you want to delete this week?`)) {
      return;
    }
  }

  // Clear deleted week's entries from preserved map
  removedWeek.forEach(day => {
    if (day.date && timesheetState.entriesByDate) {
      delete timesheetState.entriesByDate[day.date];
    }
  });

  const startInput = document.getElementById('period-start');
  const endInput = document.getElementById('period-end');
  const isFirst = wIdx === 0;
  const isLast = wIdx === timesheetState.weeks.length - 1;

  if (isLast && endInput && timesheetState.weeks[wIdx - 1]?.length) {
    const prevWeek = timesheetState.weeks[wIdx - 1];
    const newEnd = prevWeek[prevWeek.length - 1].date;
    if (newEnd) {
      endInput.value = newEnd;
      syncTimesheetWithPeriod();
      scheduleAutoSave();
      return;
    }
  }

  if (isFirst && startInput && timesheetState.weeks[1]?.length) {
    const nextWeek = timesheetState.weeks[1];
    const newStart = nextWeek[0].date;
    if (newStart) {
      startInput.value = newStart;
      syncTimesheetWithPeriod();
      scheduleAutoSave();
      return;
    }
  }

  timesheetState.weeks.splice(wIdx, 1);
  if (currentWeekIndex >= timesheetState.weeks.length) {
    currentWeekIndex = Math.max(0, timesheetState.weeks.length - 1);
  }
  
  renderWeekTabs();
  renderDailyRows();
  recalculateTotals();
  updateWeekStartDateField();
  if (typeof buildPrintLayout === 'function') buildPrintLayout();
  scheduleAutoSave();
}

function renderWeekTabs() {
  const container = document.getElementById('week-tabs-container');
  container.innerHTML = '';
  const totalWeeks = timesheetState.weeks.length;
  
  timesheetState.weeks.forEach((week, wIdx) => {
    let weekTotal = 0;
    week.forEach(d => weekTotal += d.hours);
    
    const tabButton = document.createElement('div');
    tabButton.id = `tab-week-${wIdx}`;
    tabButton.className = `tab-week cursor-pointer flex items-center gap-1.5 ${currentWeekIndex === wIdx ? 'active' : ''}`;
    
    const labelSpan = document.createElement('span');
    labelSpan.innerText = `Week ${wIdx + 1}`;
    
    const badgeSpan = document.createElement('span');
    badgeSpan.className = 'tab-hours-badge';
    badgeSpan.innerText = `${weekTotal.toFixed(1)}h`;

    tabButton.appendChild(labelSpan);
    tabButton.appendChild(badgeSpan);
    
    if (totalWeeks > 1) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-delete-week';
      delBtn.title = 'Delete Week';
      delBtn.setAttribute('aria-label', `Delete Week ${wIdx + 1}`);
      delBtn.innerHTML = '&times;';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteWeek(wIdx);
      });
      tabButton.appendChild(delBtn);
    }
    
    tabButton.addEventListener('click', () => {
      currentWeekIndex = wIdx;
      document.querySelectorAll('.tab-week').forEach(btn => btn.classList.remove('active'));
      tabButton.classList.add('active');
      
      const label = document.getElementById('week-total-label');
      if (label) label.innerText = `Week ${wIdx + 1} Total`;
      
      renderDailyRows();
      recalculateTotals();
      updateWeekStartDateField();
    });
    
    container.appendChild(tabButton);
  });

  // Update week total label for active week
  const weekTotalLabel = document.getElementById('week-total-label');
  if (weekTotalLabel) {
    weekTotalLabel.innerText = totalWeeks > 0 ? `Week ${currentWeekIndex + 1} Total` : 'Weekly Total';
  }

  // Update remove week button state
  const removeBtn = document.getElementById('btn-remove-week');
  if (removeBtn) {
    if (timesheetState.weeks.length <= 1) {
      removeBtn.disabled = true;
      removeBtn.style.opacity = '0.35';
      removeBtn.style.cursor = 'not-allowed';
    } else {
      removeBtn.disabled = false;
      removeBtn.style.opacity = '1';
      removeBtn.style.cursor = 'pointer';
    }
  }
}


function renderDailyRows() {
  const tbody = document.getElementById('table-rows-body');
  tbody.innerHTML = '';
  
  const activeWeekDays = timesheetState.weeks[currentWeekIndex];
  if (!activeWeekDays || activeWeekDays.length === 0) {
    const startVal = document.getElementById('period-start')?.value || '';
    const endVal = document.getElementById('period-end')?.value || '';
    const startDate = parseLocalDate(startVal);
    const endDate = parseLocalDate(endVal);
    let emptyMessage = 'Select a Start Date and End Date to display the timesheet.';
    if (startDate && endDate) {
      emptyMessage = endDate < startDate
        ? 'End Date must be on or after Start Date.'
        : 'No working days (Mon–Sat) fall within the selected reporting period.';
    }
    const emptyTr = document.createElement('tr');
    emptyTr.innerHTML = `<td colspan="10" style="padding: 24px 16px; text-align: center; color: var(--text-medium); font-size: 13px;">${emptyMessage}</td>`;
    tbody.appendChild(emptyTr);
    return;
  }
  
  // Calculate total weekly hours first so we can show it in the rowspan cell
  let weeklyTotalSum = 0;
  activeWeekDays.forEach(day => weeklyTotalSum += (Number(day.hours) || 0));
  
  activeWeekDays.forEach((day, dIdx) => {
    const tr = document.createElement('tr');
    
    // 1. Date column
    let dateCol = `
      <td class="col-date" data-label="Date" style="padding: 10px 8px; text-align: center;">
        <div style="font-family: var(--font-display); font-weight: 700; font-size: 14px; color: #0f172a;">${day.dayName}</div>
        <div id="date-label-${currentWeekIndex}-${dIdx}" style="font-size: 12px; color: #475569; font-weight: 500; margin-top: 2px; font-feature-settings: 'tnum';">${formatDateString(day.date)}</div>
      </td>
    `;
    
    // 2-5. Time In / Out (1st shift)
    let shift1Cols = `
      <td class="col-shift" data-label="In" style="padding: 8px;"><input type="time" class="table-input" id="in1-${currentWeekIndex}-${dIdx}" value="${day.in1 || ''}"></td>
      <td class="col-shift" data-label="Out" style="padding: 8px;"><input type="time" class="table-input" id="out1-${currentWeekIndex}-${dIdx}" value="${day.out1 || ''}"></td>
    `;
    
    // 6-7. Time In / Out (2nd shift)
    let shift2Cols = `
      <td class="col-shift" data-label="In (2nd)" style="padding: 8px;"><input type="time" class="table-input" id="in2-${currentWeekIndex}-${dIdx}" value="${day.in2 || ''}"></td>
      <td class="col-shift" data-label="Out (2nd)" style="padding: 8px;"><input type="time" class="table-input" id="out2-${currentWeekIndex}-${dIdx}" value="${day.out2 || ''}"></td>
    `;
    
    // 8. Total Daily Hours
    let hoursCol = `
      <td class="col-hours" data-label="Daily Hours" style="padding: 8px; text-align: center;">
        <span style="font-family: var(--font-body); font-feature-settings: 'tnum'; font-size: 14px; font-weight: 700; color: #002060; background: rgba(79, 70, 229, 0.08); padding: 4px 10px; border-radius: 6px; display: inline-block;" id="hours-display-${currentWeekIndex}-${dIdx}">${(Number(day.hours) || 0).toFixed(1)}</span>
      </td>
    `;
    
    // 9. Weekly Total column (rowspan for all days of the week on first day only)
    let weeklyTotalCol = '';
    if (dIdx === 0) {
      weeklyTotalCol = `
        <td class="col-weekly" rowspan="${activeWeekDays.length}" id="weekly-total-cell" style="padding: 8px; text-align: center; vertical-align: middle; background: rgba(79, 70, 229, 0.03); border-left: 1px solid #cbd5e1; border-right: 1px solid #cbd5e1;">
          <span style="font-family: var(--font-body); font-feature-settings: 'tnum'; font-size: 16px; font-weight: 800; color: var(--color-blue-vibrant); background: rgba(79, 70, 229, 0.08); padding: 6px 12px; border-radius: 8px; display: inline-block;" id="weekly-total-display-value">${weeklyTotalSum.toFixed(1)}</span>
        </td>
      `;
    }
    
    // 10. Student Name / ID column
    let studentCol = `
      <td class="col-student" data-label="Student Name / ID" style="padding: 8px;">
        <input type="text" class="table-input" id="student-input-${currentWeekIndex}-${dIdx}" placeholder="Enter student name or ID..." value="${escapeHtml(day.studentName || '')}">
      </td>
    `;
    
    // 11. Skills / Assignment(s) Worked On column
    let skillsCol = `
      <td class="col-skills" data-label="Skills / Assignments Worked On" style="padding: 8px;">
        <textarea class="table-input py-1.5 px-2.5 text-xs h-12 min-h-[40px] resize-y leading-snug" id="skills-input-${currentWeekIndex}-${dIdx}" placeholder="Enter skills or assignments...">${escapeHtml(day.assignment || '')}</textarea>
      </td>
    `;
    
    // 12. Progress Notes column
    let notesCol = `
      <td class="col-notes" data-label="Progress Notes" style="padding: 8px;">
        <textarea class="table-input py-1.5 px-2.5 text-xs h-12 min-h-[40px] resize-y leading-snug" id="notes-input-${currentWeekIndex}-${dIdx}" placeholder="Enter progress notes...">${escapeHtml(day.notes || '')}</textarea>
      </td>
    `;
    
    tr.innerHTML = dateCol + shift1Cols + shift2Cols + hoursCol + weeklyTotalCol + studentCol + skillsCol + notesCol;
    tbody.appendChild(tr);
    
    setupRowEvents(currentWeekIndex, dIdx);
  });

  if (timesheetState.isSubmitted) {
    updateSubmitLockState(true);
  }
  
  if (window.lucide) lucide.createIcons();
}

function setupRowEvents(wIdx, dIdx) {
  const day = timesheetState.weeks[wIdx][dIdx];
  
  // Shifts Inputs Events (listen to both change and input)
  const ids = [`in1-${wIdx}-${dIdx}`, `out1-${wIdx}-${dIdx}`, `in2-${wIdx}-${dIdx}`, `out2-${wIdx}-${dIdx}`];
  ids.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      const handleShiftUpdate = () => {
        const field = id.split('-')[0];
        day[field] = el.value;
        
        // Compute hours
        updateDailyHours(wIdx, dIdx);
        
        // Update label
        const hoursDisp = document.getElementById(`hours-display-${wIdx}-${dIdx}`);
        if (hoursDisp) hoursDisp.innerText = day.hours.toFixed(1);
        
        scheduleAutoSave();
      };

      el.addEventListener('change', handleShiftUpdate);
      el.addEventListener('input', handleShiftUpdate);
    }
  });

  // Student Name / ID text input
  const studentInput = document.getElementById(`student-input-${wIdx}-${dIdx}`);
  if (studentInput) {
    studentInput.addEventListener('input', (e) => {
      day.studentName = e.target.value;
      syncDayToEntriesMap(day);
      scheduleAutoSave();
    });
  }

  // Skills / Assignment worked on text input
  const skillsInput = document.getElementById(`skills-input-${wIdx}-${dIdx}`);
  if (skillsInput) {
    skillsInput.addEventListener('input', (e) => {
      day.assignment = e.target.value;
      syncDayToEntriesMap(day);
      scheduleAutoSave();
    });
  }

  // Progress notes text input
  const notesInput = document.getElementById(`notes-input-${wIdx}-${dIdx}`);
  if (notesInput) {
    notesInput.addEventListener('input', (e) => {
      day.notes = e.target.value;
      syncDayToEntriesMap(day);
      scheduleAutoSave();
    });
  }
}

// -------------------------------------------------------------
// Digital signature canvas handlers for all three boards
// -------------------------------------------------------------

const canvases = {
  employee: { id: 'canvas-employee', btn: 'btn-clear-employee', pl: 'placeholder-employee', field: 'employee', color: '#002060' },
  supervisor: { id: 'canvas-supervisor', btn: 'btn-clear-supervisor', pl: 'placeholder-supervisor', field: 'supervisor', color: '#002060' },
  payroll: { id: 'canvas-payroll', btn: 'btn-clear-payroll', pl: 'placeholder-payroll', field: 'payroll', color: '#002060' }
};

function initSignatures() {
  Object.keys(canvases).forEach(key => {
    const cfg = canvases[key];
    const canvasEl = document.getElementById(cfg.id);
    if (!canvasEl) return;
    const ctx = canvasEl.getContext('2d');
    const plEl = document.getElementById(cfg.pl);
    
    let isDrawing = false;
    
    // Scale size
    canvasEl.width = canvasEl.parentElement.offsetWidth || 300;
    canvasEl.height = canvasEl.parentElement.offsetHeight || 100;
    
    ctx.strokeStyle = cfg.color;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    canvasEl.addEventListener('mousedown', (e) => {
      isDrawing = true;
      if (plEl) plEl.classList.add('hidden');
      ctx.beginPath();
      ctx.moveTo(e.offsetX, e.offsetY);
    });

    canvasEl.addEventListener('mousemove', (e) => {
      if (!isDrawing) return;
      ctx.lineTo(e.offsetX, e.offsetY);
      ctx.stroke();
    });

    window.addEventListener('mouseup', () => {
      if (isDrawing) {
        isDrawing = false;
        timesheetState.signatures[cfg.field] = canvasEl.toDataURL();
        scheduleAutoSave();
      }
    });

    // Touch
    canvasEl.addEventListener('touchstart', (e) => {
      e.preventDefault();
      isDrawing = true;
      if (plEl) plEl.classList.add('hidden');
      const touch = e.touches[0];
      const rect = canvasEl.getBoundingClientRect();
      ctx.beginPath();
      ctx.moveTo(touch.clientX - rect.left, touch.clientY - rect.top);
    }, { passive: false });

    canvasEl.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (!isDrawing) return;
      const touch = e.touches[0];
      const rect = canvasEl.getBoundingClientRect();
      ctx.lineTo(touch.clientX - rect.left, touch.clientY - rect.top);
      ctx.stroke();
    }, { passive: false });

    canvasEl.addEventListener('touchend', () => {
      if (isDrawing) {
        isDrawing = false;
        timesheetState.signatures[cfg.field] = canvasEl.toDataURL();
        scheduleAutoSave();
      }
    });

    // Clear Button
    const clearBtn = document.getElementById(cfg.btn);
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
        if (plEl) plEl.classList.remove('hidden');
        timesheetState.signatures[cfg.field] = '';
        scheduleAutoSave();
      });
    }
  });
}

function isCanvasBlank(canvas) {
  if (!canvas) return true;
  const blank = document.createElement('canvas');
  blank.width = canvas.width;
  blank.height = canvas.height;
  return canvas.toDataURL() === blank.toDataURL();
}

function syncSignatureData() {
  Object.keys(canvases).forEach(key => {
    const cfg = canvases[key];
    const canvasEl = document.getElementById(cfg.id);
    if (canvasEl && !isCanvasBlank(canvasEl)) {
      timesheetState.signatures[cfg.field] = canvasEl.toDataURL();
    }
  });
  timesheetState.signatureDates.employee = document.getElementById('date-employee')?.value || timesheetState.signatureDates.employee || '';
  timesheetState.signatureDates.supervisor = document.getElementById('date-supervisor')?.value || timesheetState.signatureDates.supervisor || '';
  timesheetState.signatureDates.payroll = document.getElementById('date-payroll')?.value || timesheetState.signatureDates.payroll || '';
}

// -------------------------------------------------------------
// Auto-Save, Memory & Historical Archive Management
// -------------------------------------------------------------

const STORAGE_KEYS = {
  CURRENT_TIMESHEET: 'ssc_current_timesheet',
  ARCHIVES: 'ssc_timesheet_archives',
  TUTOR_EMAIL: 'ssc_tutor_email',
  TUTOR_NAME: 'ssc_tutor_name',
  TUTOR_ID: 'ssc_tutor_id'
};

let autoSaveDebounceTimer = null;

function setAutoSaveStatus(status, text) {
  const indicator = document.getElementById('autosave-indicator');
  const label = document.getElementById('autosave-text');
  if (!indicator || !label) return;
  
  if (status === 'saving') {
    indicator.classList.add('saving');
    label.innerText = text || 'Saving...';
  } else {
    indicator.classList.remove('saving');
    label.innerText = text || 'All changes saved';
  }
}

function scheduleAutoSave() {
  setAutoSaveStatus('saving', 'Saving...');
  clearTimeout(autoSaveDebounceTimer);
  autoSaveDebounceTimer = setTimeout(() => {
    executeAutoSave();
  }, 300);
}

function getPeriodMonthLabel(dateStr) {
  if (!dateStr) return 'Active Month';
  const parts = dateStr.split('-');
  if (parts.length >= 2) {
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const m = parseInt(parts[1], 10) - 1;
    const y = parts[0];
    if (months[m]) return `${months[m]} ${y}`;
  }
  return dateStr;
}

function getTimesheetArchives() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ARCHIVES);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function saveTimesheetArchives(archives) {
  try {
    localStorage.setItem(STORAGE_KEYS.ARCHIVES, JSON.stringify(archives));
  } catch (e) {
    console.warn('Error saving archives:', e);
  }
}

function getArchiveKey(state) {
  const tutorKey = (state.employeeEmail || state.employeeName || 'Tutor').trim().toLowerCase();
  const startKey = state.periodStart || 'current';
  const endKey = state.periodEnd || 'open';
  return `${tutorKey}__${startKey}__${endKey}`;
}

function upsertTimesheetArchive(state, options = {}) {
  const archives = getTimesheetArchives();
  const tutorKey = (state.employeeEmail || state.employeeName || 'Tutor').trim().toLowerCase();
  const legacyKey = `${tutorKey}__${state.periodStart || 'current'}`;
  let archiveKey = getArchiveKey(state);
  
  const monthLabel = getPeriodMonthLabel(state.periodStart);
  const cleanData = JSON.parse(JSON.stringify(state));
  cleanData.stagingMode = null;
  cleanData.sourceArchiveKey = null;

  let existingIdx = -1;
  if (options.sourceArchiveKey) {
    existingIdx = archives.findIndex(a => a.archiveKey === options.sourceArchiveKey);
  }
  if (existingIdx < 0 && !options.createNewCopy) {
    existingIdx = archives.findIndex(a =>
      a.archiveKey === archiveKey ||
      (a.archiveKey === legacyKey && (!a.periodEnd || a.periodEnd === state.periodEnd))
    );
  }
  if (options.createNewCopy && archives.some(a => a.archiveKey === archiveKey)) {
    archiveKey = `${archiveKey}__${Date.now()}`;
  }
  
  const record = {
    archiveKey,
    monthLabel,
    employeeName: state.employeeName || 'Student Tutor',
    employeeEmail: state.employeeEmail || '',
    tutorId: state.tutorId || '',
    periodStart: state.periodStart || '',
    periodEnd: state.periodEnd || '',
    totalHours: state.totalHours || 0,
    isSubmitted: state.isSubmitted || false,
    lastSaved: state.lastSaved || new Date().toISOString(),
    data: cleanData
  };
  
  if (existingIdx >= 0) {
    archives[existingIdx] = record;
  } else {
    archives.unshift(record);
  }
  
  if (archives.length > 40) {
    archives.length = 40;
  }
  
  saveTimesheetArchives(archives);
  return archiveKey;
}

function executeAutoSave(options = {}) {
  clearTimeout(autoSaveDebounceTimer);
  
  timesheetState.employeeName = document.getElementById('emp-name')?.value.trim() || timesheetState.employeeName || '';
  timesheetState.employeeEmail = (document.getElementById('modal-tutor-email')?.value || document.getElementById('emp-email')?.value || timesheetState.employeeEmail || '').trim();
  timesheetState.tutorId = document.getElementById('emp-id')?.value.trim() || timesheetState.tutorId || '';
  const startInputEl = document.getElementById('period-start');
  const endInputEl = document.getElementById('period-end');
  if (startInputEl) timesheetState.periodStart = startInputEl.value;
  if (endInputEl) timesheetState.periodEnd = endInputEl.value;
  
  timesheetState.signatureDates.employee = document.getElementById('date-employee')?.value || timesheetState.signatureDates.employee || '';
  timesheetState.signatureDates.supervisor = document.getElementById('date-supervisor')?.value || timesheetState.signatureDates.supervisor || '';
  timesheetState.signatureDates.payroll = document.getElementById('date-payroll')?.value || timesheetState.signatureDates.payroll || '';
  
  syncSignatureData();
  syncEntriesMapFromWeeks({ pruneOutOfRange: Boolean(options.commitArchive) });
  
  let totalHours = 0;
  if (timesheetState.weeks) {
    timesheetState.weeks.forEach(week => {
      week.forEach(day => {
        totalHours += (Number(day.hours) || 0);
      });
    });
  }
  timesheetState.totalHours = totalHours;
  timesheetState.lastSaved = new Date().toISOString();

  if (typeof buildPrintLayout === 'function') {
    buildPrintLayout();
  }
  
  try {
    if (timesheetState.employeeEmail) saveTutorEmail(timesheetState.employeeEmail);
    if (timesheetState.employeeName) localStorage.setItem(STORAGE_KEYS.TUTOR_NAME, timesheetState.employeeName);
    if (timesheetState.tutorId) localStorage.setItem(STORAGE_KEYS.TUTOR_ID, timesheetState.tutorId);
    
    const shouldCommitArchive = !timesheetState.stagingMode || Boolean(options.commitArchive);
    if (shouldCommitArchive) {
      const wasReuse = timesheetState.stagingMode === 'reuse';
      const savedKey = upsertTimesheetArchive(timesheetState, {
        sourceArchiveKey: timesheetState.sourceArchiveKey,
        createNewCopy: wasReuse
      });
      timesheetState.stagingMode = null;
      timesheetState.sourceArchiveKey = savedKey;
    }

    localStorage.setItem(STORAGE_KEYS.CURRENT_TIMESHEET, JSON.stringify(timesheetState));
    
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (timesheetState.stagingMode === 'reuse') {
      setAutoSaveStatus('saved', 'Reusing timesheet (Save Snapshot to archive)');
    } else if (timesheetState.stagingMode === 'edit') {
      setAutoSaveStatus('saved', 'Editing timesheet (Save Snapshot to update)');
    } else {
      setAutoSaveStatus('saved', `Saved (${timeStr})`);
    }
  } catch (err) {
    console.warn('Auto-save error:', err);
    setAutoSaveStatus('saved', 'All changes saved');
  }
}

function restoreCanvasSignatures() {
  Object.keys(canvases).forEach(key => {
    const cfg = canvases[key];
    const canvasEl = document.getElementById(cfg.id);
    const plEl = document.getElementById(cfg.pl);
    if (!canvasEl) return;
    
    const ctx = canvasEl.getContext('2d');
    const sigData = timesheetState.signatures[cfg.field];
    if (sigData) {
      const img = new Image();
      img.onload = () => {
        ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
        ctx.drawImage(img, 0, 0, canvasEl.width, canvasEl.height);
        if (plEl) plEl.classList.add('hidden');
      };
      img.src = sigData;
    } else {
      ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
      if (plEl) plEl.classList.remove('hidden');
    }
  });
}

function updateSubmitLockState(isLocked) {
  timesheetState.isSubmitted = isLocked;
  const unlockBtn = document.getElementById('btn-unlock-form');
  
  document.querySelectorAll('#timesheet-form input:not(#emp-position):not(#emp-dept), #timesheet-form select, #timesheet-form textarea').forEach(el => {
    el.disabled = isLocked;
    if (isLocked) {
      el.classList.add('cursor-not-allowed');
    } else {
      el.classList.remove('cursor-not-allowed');
    }
  });

  const addWeekBtn = document.getElementById('btn-add-week');
  if (addWeekBtn) addWeekBtn.disabled = isLocked;
  const removeWeekBtn = document.getElementById('btn-remove-week');
  if (removeWeekBtn) {
    removeWeekBtn.disabled = isLocked || timesheetState.weeks.length <= 1;
  }
  
  if (unlockBtn) {
    if (isLocked) {
      unlockBtn.classList.remove('hidden');
    } else {
      unlockBtn.classList.add('hidden');
    }
  }
}

function restoreSavedTimesheet() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CURRENT_TIMESHEET);
    if (!raw) return false;
    
    const saved = JSON.parse(raw);
    if (!saved || (!saved.weeks && !saved.periodStart && !saved.periodEnd)) return false;
    
    timesheetState = {
      employeeName: saved.employeeName || '',
      employeeEmail: saved.employeeEmail || '',
      tutorId: saved.tutorId || '',
      periodStart: saved.periodStart || '',
      periodEnd: saved.periodEnd || '',
      weeks: Array.isArray(saved.weeks) ? saved.weeks : [],
      entriesByDate: (saved.entriesByDate && typeof saved.entriesByDate === 'object') ? saved.entriesByDate : {},
      signatures: saved.signatures || { employee: '', supervisor: '', payroll: '' },
      signatureDates: saved.signatureDates || { employee: '', supervisor: '', payroll: '' },
      isSubmitted: Boolean(saved.isSubmitted),
      stagingMode: saved.stagingMode || null,
      sourceArchiveKey: saved.sourceArchiveKey || null,
      submittedAt: saved.submittedAt,
      lastSaved: saved.lastSaved
    };
    
    // Preserve any legacy week entries into entriesByDate and exclude Sundays only
    timesheetState.weeks = timesheetState.weeks
      .map(week => {
        if (!Array.isArray(week)) return [];
        week.forEach(day => syncDayToEntriesMap(day));
        return week.filter(d => d.dayName !== 'Sun' && d.dayNameFull !== 'Sunday');
      })
      .filter(week => week.length > 0);
    
    if (document.getElementById('emp-name')) {
      document.getElementById('emp-name').value = timesheetState.employeeName || '';
    }
    if (document.getElementById('emp-email')) {
      document.getElementById('emp-email').value = timesheetState.employeeEmail || '';
    }
    if (document.getElementById('modal-tutor-email')) {
      document.getElementById('modal-tutor-email').value = timesheetState.employeeEmail || '';
    }
    if (document.getElementById('emp-id')) {
      document.getElementById('emp-id').value = timesheetState.tutorId || '';
    }
    if (document.getElementById('period-start')) {
      document.getElementById('period-start').value = timesheetState.periodStart || '';
    }
    if (document.getElementById('period-end')) {
      document.getElementById('period-end').value = timesheetState.periodEnd || '';
    }
    
    if (document.getElementById('date-employee')) {
      document.getElementById('date-employee').value = timesheetState.signatureDates.employee || '';
    }
    if (document.getElementById('date-supervisor')) {
      document.getElementById('date-supervisor').value = timesheetState.signatureDates.supervisor || '';
    }
    if (document.getElementById('date-payroll')) {
      document.getElementById('date-payroll').value = timesheetState.signatureDates.payroll || '';
    }
    
    currentWeekIndex = 0;
    if (parseLocalDate(timesheetState.periodStart) && parseLocalDate(timesheetState.periodEnd)) {
      syncTimesheetWithPeriod({ resetWeekIndex: true });
    } else if (timesheetState.weeks.length === 0) {
      initDefaultReportingPeriod();
    } else {
      renderWeekTabs();
      renderDailyRows();
      recalculateTotals();
      updateWeekStartDateField();
      updateReportingPeriodDisplay();
    }
    
    updateSubmitLockState(timesheetState.isSubmitted);
    restoreCanvasSignatures();
    
    if (timesheetState.stagingMode === 'reuse') {
      setAutoSaveStatus('saved', 'Reusing timesheet (Save Snapshot to archive)');
    } else if (timesheetState.stagingMode === 'edit') {
      setAutoSaveStatus('saved', 'Editing timesheet (Save Snapshot to update)');
    } else {
      setAutoSaveStatus('saved', '✓ Restored from memory');
    }
    return true;
  } catch (err) {
    console.warn('Error restoring timesheet:', err);
    return false;
  }
}

function startNewMonth() {
  const currentMonthLabel = getPeriodMonthLabel(timesheetState.periodStart);
  
  const proceed = confirm(
    `🗓️ Start timesheet for next month?\n\n` +
    `• Your current timesheet (${currentMonthLabel}) will be safely archived in "Saved Months".\n` +
    `• Your Tutor Profile (Name, Email, ID) will be kept.\n` +
    `• Shifts and notes will be cleared and new dates set for the upcoming month.`
  );
  if (!proceed) return;
  
  executeAutoSave({ commitArchive: true });
  
  let year;
  let month;
  const parsedStart = parseLocalDate(timesheetState.periodStart);
  if (parsedStart) {
    year = parsedStart.getFullYear();
    month = parsedStart.getMonth() + 2; // +1 for 1-based, +1 for next month
  } else {
    const now = new Date();
    year = now.getFullYear();
    month = now.getMonth() + 2;
  }
  if (month > 12) {
    month = 1;
    year += 1;
  }
  const lastDayOfMonth = new Date(year, month, 0).getDate();
  const pad = n => String(n).padStart(2, '0');
  const nextStart = `${year}-${pad(month)}-01`;
  const nextEnd = `${year}-${pad(month)}-${pad(lastDayOfMonth)}`;
  
  timesheetState.periodStart = nextStart;
  timesheetState.periodEnd = nextEnd;
  timesheetState.isSubmitted = false;
  timesheetState.signatures = { employee: '', supervisor: '', payroll: '' };
  timesheetState.signatureDates = { employee: '', supervisor: '', payroll: '' };
  timesheetState.weeks = [];
  timesheetState.entriesByDate = {};
  timesheetState.stagingMode = null;
  timesheetState.sourceArchiveKey = null;
  currentWeekIndex = 0;
  
  if (document.getElementById('period-start')) document.getElementById('period-start').value = nextStart;
  if (document.getElementById('period-end')) document.getElementById('period-end').value = nextEnd;
  if (document.getElementById('date-employee')) document.getElementById('date-employee').value = '';
  if (document.getElementById('date-supervisor')) document.getElementById('date-supervisor').value = '';
  if (document.getElementById('date-payroll')) document.getElementById('date-payroll').value = '';
  
  Object.keys(canvases).forEach(key => {
    const cfg = canvases[key];
    const canvasEl = document.getElementById(cfg.id);
    const plEl = document.getElementById(cfg.pl);
    if (canvasEl) {
      const ctx = canvasEl.getContext('2d');
      ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    }
    if (plEl) plEl.classList.remove('hidden');
  });
  
  updateSubmitLockState(false);
  syncTimesheetWithPeriod({ resetWeekIndex: true });
  
  executeAutoSave({ commitArchive: true });
  
  const newMonthLabel = getPeriodMonthLabel(nextStart);
  alert(`🎉 Welcome to ${newMonthLabel}!\n\nYour timesheet is ready to edit. You can switch back to previous months anytime from "Saved Months".`);
}

function openHistoryModal() {
  executeAutoSave();
  
  const container = document.getElementById('history-items-container');
  if (!container) return;
  
  const archives = getTimesheetArchives();
  if (archives.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: 2.5rem 1rem; color: #64748b; background: #f8fafc; border-radius: 12px; border: 1px dashed #cbd5e1;">
        <i data-lucide="inbox" style="width: 32px; height: 32px; color: #94a3b8; margin-bottom: 8px;"></i>
        <div style="font-weight: 600; font-size: 14px; color: #334155;">No saved timesheet archives yet</div>
        <p style="font-size: 12px; margin-top: 4px; margin-bottom: 0;">Your active timesheet is saved automatically as you type.</p>
      </div>
    `;
  } else {
    let html = '';
    const currentKey = timesheetState.sourceArchiveKey || getArchiveKey(timesheetState);
    const currentTutor = (timesheetState.employeeEmail || timesheetState.employeeName || '').trim().toLowerCase();
    const legacyCurrentKey = `${currentTutor}__${timesheetState.periodStart || 'current'}`;
    
    archives.forEach((item, idx) => {
      const isCurrent = (item.archiveKey === currentKey) || (item.archiveKey === legacyCurrentKey && (!item.periodEnd || item.periodEnd === timesheetState.periodEnd));
      const formattedSavedDate = new Date(item.lastSaved).toLocaleString([], {
        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
      });
      const hoursNum = (item.totalHours || 0).toFixed(1);
      
      html += `
        <div class="history-card ${isCurrent ? 'current' : ''}">
          <div style="display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1;">
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <strong style="font-family: var(--font-display); font-size: 14px; color: #0f172a;">${escapeHtml(item.monthLabel)}</strong>
              ${isCurrent ? '<span style="font-size: 10px; font-weight: 700; color: #4f46e5; background: #e0e7ff; padding: 2px 7px; border-radius: 9999px;">Current Active</span>' : ''}
              ${item.isSubmitted ? '<span style="font-size: 10px; font-weight: 600; color: #16a34a; background: #dcfce7; padding: 2px 7px; border-radius: 9999px;">Submitted</span>' : '<span style="font-size: 10px; font-weight: 600; color: #d97706; background: #fef3c7; padding: 2px 7px; border-radius: 9999px;">Draft</span>'}
            </div>
            <div style="font-size: 12px; color: #475569; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <span><strong>Tutor:</strong> ${escapeHtml(item.employeeName)} ${item.employeeEmail ? `(${escapeHtml(item.employeeEmail)})` : ''}</span>
              ${item.periodStart ? `<span>&bull; Period: ${formatDateString(item.periodStart)} – ${formatDateString(item.periodEnd)}</span>` : ''}
            </div>
            <div style="font-size: 11px; color: #94a3b8;">
              Last updated: ${formattedSavedDate}
            </div>
          </div>
          
          <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
            <div class="history-badge-hours">${hoursNum} hrs</div>
            <button type="button" class="btn-primary btn-load-archive" data-index="${idx}" style="padding: 6px 12px; font-size: 12px;">
              ${(isCurrent && !timesheetState.isSubmitted) ? 'Viewing' : 'Load & Edit'}
            </button>
            <button type="button" class="btn-secondary btn-reuse-archive" data-index="${idx}" style="padding: 6px 11px; font-size: 12px;" title="Reuse as a new editable timesheet without overwriting this saved copy">
              Reuse
            </button>
            <button type="button" class="btn-secondary btn-delete-archive" data-index="${idx}" style="padding: 6px 10px; font-size: 12px; color: #ef4444;" title="Delete this saved timesheet">
              <i data-lucide="trash-2" style="width: 13px; height: 13px;"></i>
            </button>
          </div>
        </div>
      `;
    });
    container.innerHTML = html;
  }
  
  if (window.lucide) lucide.createIcons();
  document.getElementById('modal-history').classList.remove('hidden');
  
  container.querySelectorAll('.btn-load-archive').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt(e.currentTarget.getAttribute('data-index'), 10);
      loadArchiveByIndex(idx);
    });
  });

  container.querySelectorAll('.btn-reuse-archive').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt(e.currentTarget.getAttribute('data-index'), 10);
      reuseArchiveByIndex(idx);
    });
  });
  
  container.querySelectorAll('.btn-delete-archive').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt(e.currentTarget.getAttribute('data-index'), 10);
      deleteArchiveByIndex(idx);
    });
  });
}

function loadArchiveByIndex(idx) {
  const archives = getTimesheetArchives();
  const selected = archives[idx];
  if (!selected || !selected.data) return;
  
  const loaded = JSON.parse(JSON.stringify(selected.data));
  loaded.isSubmitted = false;
  loaded.stagingMode = 'edit';
  loaded.sourceArchiveKey = selected.archiveKey;

  timesheetState = loaded;
  localStorage.setItem(STORAGE_KEYS.CURRENT_TIMESHEET, JSON.stringify(timesheetState));
  
  restoreSavedTimesheet();
  document.getElementById('modal-history').classList.add('hidden');
}

function reuseArchiveByIndex(idx) {
  const archives = getTimesheetArchives();
  const selected = archives[idx];
  if (!selected || !selected.data) return;

  const reused = JSON.parse(JSON.stringify(selected.data));
  reused.isSubmitted = false;
  delete reused.submittedAt;
  reused.signatures = { employee: '', supervisor: '', payroll: '' };
  reused.signatureDates = { employee: '', supervisor: '', payroll: '' };
  reused.stagingMode = 'reuse';
  reused.sourceArchiveKey = null;

  timesheetState = reused;
  localStorage.setItem(STORAGE_KEYS.CURRENT_TIMESHEET, JSON.stringify(timesheetState));

  restoreSavedTimesheet();
  document.getElementById('modal-history').classList.add('hidden');
}

function deleteArchiveByIndex(idx) {
  const archives = getTimesheetArchives();
  const selected = archives[idx];
  if (!selected) return;
  
  if (!confirm(`Are you sure you want to delete the saved timesheet for ${selected.monthLabel} (${selected.employeeName})?`)) {
    return;
  }
  
  archives.splice(idx, 1);
  saveTimesheetArchives(archives);
  openHistoryModal();
}

function startNewTutor() {
  const proceed = confirm(
    '👤 Start a fresh timesheet for a new tutor?\n\n' +
    '• Current timesheets are safely saved in "Saved Months".\n' +
    '• The form will be cleared for the new tutor to enter their details and hours.'
  );
  if (!proceed) return;
  
  executeAutoSave({ commitArchive: true });
  
  timesheetState = {
    employeeName: '',
    employeeEmail: '',
    tutorId: '',
    periodStart: '',
    periodEnd: '',
    weeks: [],
    entriesByDate: {},
    signatures: { employee: '', supervisor: '', payroll: '' },
    signatureDates: { employee: '', supervisor: '', payroll: '' },
    isSubmitted: false,
    stagingMode: null,
    sourceArchiveKey: null
  };
  
  if (document.getElementById('emp-name')) document.getElementById('emp-name').value = '';
  if (document.getElementById('emp-email')) document.getElementById('emp-email').value = '';
  if (document.getElementById('emp-id')) document.getElementById('emp-id').value = '';
  if (document.getElementById('period-start')) document.getElementById('period-start').value = '';
  if (document.getElementById('period-end')) document.getElementById('period-end').value = '';
  if (document.getElementById('date-employee')) document.getElementById('date-employee').value = '';
  if (document.getElementById('date-supervisor')) document.getElementById('date-supervisor').value = '';
  if (document.getElementById('date-payroll')) document.getElementById('date-payroll').value = '';
  
  Object.keys(canvases).forEach(key => {
    const cfg = canvases[key];
    const canvasEl = document.getElementById(cfg.id);
    const plEl = document.getElementById(cfg.pl);
    if (canvasEl) {
      const ctx = canvasEl.getContext('2d');
      ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    }
    if (plEl) plEl.classList.remove('hidden');
  });
  
  updateSubmitLockState(false);
  initDefaultReportingPeriod();
  
  executeAutoSave();
  
  document.getElementById('modal-history')?.classList.add('hidden');
  document.getElementById('emp-name')?.focus();
}

function saveDraft() {
  executeAutoSave({ commitArchive: true });
  alert('Timesheet snapshot saved to memory! All changes are continuously auto-saved.');
}

function loadDraft() {
  if (restoreSavedTimesheet()) {
    alert('Timesheet restored from memory!');
  } else {
    alert('No saved timesheet found in memory.');
  }
}

// -------------------------------------------------------------
// App Initialization Setup
// -------------------------------------------------------------

document.addEventListener('DOMContentLoaded', () => {
  // Splash Screen Fade Out Trigger
  const splash = document.getElementById('splash-screen');
  if (splash) {
    setTimeout(() => {
      splash.classList.add('fade-out-splash');
      setTimeout(() => {
        splash.remove();
      }, 500);
    }, 1800);
  }

  initSignatures();

  // Restore saved timesheet from memory (persists table inputs, shifts, notes, profile across all sessions)
  const isRestored = restoreSavedTimesheet();
  if (!isRestored) {
    initDefaultReportingPeriod();

    // Restore saved tutor profile across all entries whenever the user uses the web app
    const savedProfile = getSavedTutorProfile();
    if (savedProfile.email) {
      const empEmail = document.getElementById('emp-email');
      if (empEmail) empEmail.value = savedProfile.email;
      const modalEmail = document.getElementById('modal-tutor-email');
      if (modalEmail) modalEmail.value = savedProfile.email;
      timesheetState.employeeEmail = savedProfile.email;
      const badge = document.getElementById('modal-email-status-badge');
      if (badge) badge.style.display = 'inline-block';
    }
    if (savedProfile.name) {
      const empName = document.getElementById('emp-name');
      if (empName && !empName.value) {
        empName.value = savedProfile.name;
        timesheetState.employeeName = savedProfile.name;
      }
    }
    if (savedProfile.id) {
      const empId = document.getElementById('emp-id');
      if (empId && !empId.value) {
        empId.value = savedProfile.id;
        timesheetState.tutorId = savedProfile.id;
      }
    }
  }

  // Auto-save tutor details on input & change so they are kept for memory and all entries
  const empEmailInput = document.getElementById('emp-email');
  if (empEmailInput) {
    empEmailInput.addEventListener('input', (e) => {
      saveTutorEmail(e.target.value);
      scheduleAutoSave();
    });
    empEmailInput.addEventListener('change', (e) => {
      saveTutorEmail(e.target.value);
      executeAutoSave();
    });
  }

  const modalEmailInput = document.getElementById('modal-tutor-email');
  if (modalEmailInput) {
    modalEmailInput.addEventListener('input', (e) => {
      saveTutorEmail(e.target.value);
      scheduleAutoSave();
    });
    modalEmailInput.addEventListener('change', (e) => {
      saveTutorEmail(e.target.value);
      executeAutoSave();
    });
  }

  const empNameInput = document.getElementById('emp-name');
  if (empNameInput) {
    empNameInput.addEventListener('input', (e) => {
      const val = e.target.value.trim();
      timesheetState.employeeName = val;
      scheduleAutoSave();
    });
    empNameInput.addEventListener('change', () => executeAutoSave());
  }

  const empIdInput = document.getElementById('emp-id');
  if (empIdInput) {
    empIdInput.addEventListener('input', (e) => {
      const val = e.target.value.trim();
      timesheetState.tutorId = val;
      scheduleAutoSave();
    });
    empIdInput.addEventListener('change', () => executeAutoSave());
  }

  // Period Date Range Synchronization Events (Start Date & End Date)
  const handlePeriodChange = (e) => {
    const startVal = document.getElementById('period-start')?.value || '';
    const endVal = document.getElementById('period-end')?.value || '';
    if (e.type === 'input' && (!parseLocalDate(startVal) || !parseLocalDate(endVal))) {
      return;
    }
    syncTimesheetWithPeriod({ resetWeekIndex: e?.target?.id === 'period-start' });
    executeAutoSave();
  };

  ['period-start', 'period-end'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('change', handlePeriodChange);
      el.addEventListener('input', handlePeriodChange);
    }
  });

  // Date Signed Events
  ['date-employee', 'date-supervisor', 'date-payroll'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', () => {
      executeAutoSave();
    });
  });

  // Add Week tab click
  document.getElementById('btn-add-week')?.addEventListener('click', () => {
    const startInput = document.getElementById('period-start');
    const endInput = document.getElementById('period-end');
    const startDate = parseLocalDate(startInput?.value || '');
    const endDate = parseLocalDate(endInput?.value || '');

    if (startDate && endDate && endDate >= startDate) {
      const lastWeek = timesheetState.weeks[timesheetState.weeks.length - 1];
      const anchorStr = (lastWeek && lastWeek[lastWeek.length - 1]?.date) || endInput.value;
      const anchorDate = parseLocalDate(anchorStr) || endDate;
      const mondayKey = getMondayKey(anchorDate);
      const nextMonday = parseLocalDate(mondayKey);
      nextMonday.setDate(nextMonday.getDate() + 7);
      const nextSaturday = new Date(nextMonday);
      nextSaturday.setDate(nextMonday.getDate() + 5);
      endInput.value = toISODate(nextSaturday);
      syncTimesheetWithPeriod({ selectLastWeek: true });
      scheduleAutoSave();
      return;
    }

    timesheetState.weeks.push(createEmptyWeek());
    currentWeekIndex = timesheetState.weeks.length - 1;
    renderWeekTabs();
    renderDailyRows();
    recalculateTotals();
    updateWeekStartDateField();
    if (typeof buildPrintLayout === 'function') buildPrintLayout();
    scheduleAutoSave();
  });

  // Remove Week click
  const btnRemoveWeek = document.getElementById('btn-remove-week');
  if (btnRemoveWeek) {
    btnRemoveWeek.addEventListener('click', () => {
      if (timesheetState.weeks.length <= 1) {
        alert('You must keep at least one week on the timesheet.');
        return;
      }
      const confirmRemove = confirm(`Remove Week ${currentWeekIndex + 1}? Any hours entered for this week will be deleted.`);
      if (!confirmRemove) return;

      const removedWeek = timesheetState.weeks[currentWeekIndex];
      removedWeek.forEach(day => {
        if (day.date && timesheetState.entriesByDate) {
          delete timesheetState.entriesByDate[day.date];
        }
      });

      const startInput = document.getElementById('period-start');
      const endInput = document.getElementById('period-end');
      const isFirst = currentWeekIndex === 0;
      const isLast = currentWeekIndex === timesheetState.weeks.length - 1;

      if (isLast && endInput && timesheetState.weeks[currentWeekIndex - 1]?.length) {
        const prevWeek = timesheetState.weeks[currentWeekIndex - 1];
        const newEnd = prevWeek[prevWeek.length - 1].date;
        if (newEnd) {
          endInput.value = newEnd;
          syncTimesheetWithPeriod({ selectLastWeek: true });
          scheduleAutoSave();
          return;
        }
      }

      if (isFirst && startInput && timesheetState.weeks[1]?.length) {
        const nextWeek = timesheetState.weeks[1];
        const newStart = nextWeek[0].date;
        if (newStart) {
          startInput.value = newStart;
          syncTimesheetWithPeriod({ resetWeekIndex: true });
          scheduleAutoSave();
          return;
        }
      }

      timesheetState.weeks.splice(currentWeekIndex, 1);
      if (currentWeekIndex >= timesheetState.weeks.length) {
        currentWeekIndex = timesheetState.weeks.length - 1;
      }
      renderWeekTabs();
      renderDailyRows();
      recalculateTotals();
      updateWeekStartDateField();
      if (typeof buildPrintLayout === 'function') buildPrintLayout();
      scheduleAutoSave();
    });
  }

  // New Month buttons (Header, Footer, and Modal)
  ['btn-new-month', 'btn-new-month-footer', 'btn-modal-new-month'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', () => {
      startNewMonth();
    });
  });

  // History / Saved Months Modal buttons
  document.getElementById('btn-history-modal')?.addEventListener('click', () => {
    openHistoryModal();
  });
  document.getElementById('btn-close-history')?.addEventListener('click', () => {
    document.getElementById('modal-history')?.classList.add('hidden');
  });
  document.getElementById('btn-close-history-footer')?.addEventListener('click', () => {
    document.getElementById('modal-history')?.classList.add('hidden');
  });
  document.getElementById('btn-modal-new-tutor')?.addEventListener('click', () => {
    startNewTutor();
  });

  // Unlock / Edit Timesheet button
  document.getElementById('btn-unlock-form')?.addEventListener('click', () => {
    if (!timesheetState.stagingMode) {
      timesheetState.stagingMode = 'edit';
      timesheetState.sourceArchiveKey = timesheetState.sourceArchiveKey || getArchiveKey(timesheetState);
    }
    updateSubmitLockState(false);
    executeAutoSave();
    alert('Timesheet unlocked! You can now edit any hours, dates, or notes.');
  });

  // Footer Download PDF button
  const pdfFooterBtn = document.getElementById('btn-download-pdf-footer');
  if (pdfFooterBtn) {
    pdfFooterBtn.addEventListener('click', () => {
      downloadTimesheetPDFDirectly();
    });
  }

  // Draft / Snapshot button
  document.getElementById('btn-save-draft')?.addEventListener('click', () => {
    saveDraft();
  });

  // Ensure auto-save runs before page unload or when tab hides
  window.addEventListener('beforeunload', () => {
    executeAutoSave();
  });
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      executeAutoSave();
    }
  });

  // Helper to generate PDF attachment, send email to boss, CC tutor, and confirm on success
  async function sendTimesheetEmail() {
    const employeeName = document.getElementById('emp-name')?.value.trim() || 'Tutor';
    let tutorEmail = (document.getElementById('modal-tutor-email')?.value || document.getElementById('emp-email')?.value || localStorage.getItem(TUTOR_STORAGE_KEYS.EMAIL) || '').trim();

    const statusBanner = document.getElementById('email-status-banner');
    const sendBtn = document.getElementById('btn-send-email');
    const downloadBtn = document.getElementById('btn-download-pdf');
    const closeBtn = document.getElementById('btn-close-modal');

    // Validate Tutor Email before transmission
    if (!tutorEmail) {
      if (statusBanner) {
        statusBanner.className = 'alert-banner-error';
        statusBanner.innerHTML = '<strong>⚠️ Tutor Email Required:</strong> Please enter your Tutor Email above before sending to your supervisor.';
        statusBanner.style.display = 'block';
      }
      const modalInput = document.getElementById('modal-tutor-email');
      if (modalInput) {
        modalInput.focus();
        modalInput.style.borderColor = '#ef4444';
      }
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(tutorEmail)) {
      if (statusBanner) {
        statusBanner.className = 'alert-banner-error';
        statusBanner.innerHTML = '<strong>⚠️ Invalid Email:</strong> Please enter a valid email address (e.g. tutor@livingstone.edu).';
        statusBanner.style.display = 'block';
      }
      const modalInput = document.getElementById('modal-tutor-email');
      if (modalInput) {
        modalInput.focus();
        modalInput.style.borderColor = '#ef4444';
      }
      return;
    }

    // Save and sync tutor email
    saveTutorEmail(tutorEmail);

    const tutorId = document.getElementById('emp-id')?.value.trim() || 'N/A';
    const position = document.getElementById('emp-position')?.value.trim() || 'Tutor';
    const department = document.getElementById('emp-dept')?.value.trim() || 'Academic Support Center';
    const periodStart = document.getElementById('period-start')?.value || 'N/A';
    const periodEnd = document.getElementById('period-end')?.value || 'N/A';
    const periodDisplay = (periodStart !== 'N/A' && periodEnd !== 'N/A')
      ? `${formatDateString(periodStart)} – ${formatDateString(periodEnd)}`
      : 'Not Specified';

    // Calculate totals dynamically for all weeks
    let grandTotal = 0;
    timesheetState.weeks.forEach(week => {
      week.forEach(day => {
        grandTotal += (day.hours || 0);
      });
    });

    const sigDate = timesheetState.signatureDates.employee
      ? formatDateString(timesheetState.signatureDates.employee)
      : formatDateString(new Date().toISOString().split('T')[0]);

    const subject = `[Timesheet Submission] ${employeeName} (${tutorEmail}) - Tutor (${periodDisplay})`;

    // Short, professional email body (HTML)
    const emailHtml = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b; line-height: 1.5; padding: 24px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; max-width: 600px;">
        <div style="border-bottom: 2px solid #4f46e5; padding-bottom: 12px; margin-bottom: 18px;">
          <h2 style="margin: 0; font-size: 1.25rem; color: #002060;">Livingstone College &bull; Success Center</h2>
        </div>
        <p style="font-size: 15px; margin-top: 0;">Hello Mr. Davis,</p>
        <p style="font-size: 14px; color: #334155;">
          Please find attached my official completed and digitally authorized timesheet for the reporting period <strong>${periodDisplay}</strong>.
        </p>
        <div style="background: #f8fafc; border-radius: 8px; padding: 14px 18px; margin: 18px 0; border-left: 4px solid #4f46e5;">
          <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <tr>
              <td style="padding: 3px 0; color: #64748b; width: 38%;">Tutor Name:</td>
              <td style="padding: 3px 0; font-weight: 600; color: #0f172a;">${escapeHtml(employeeName)}</td>
            </tr>
            <tr>
              <td style="padding: 3px 0; color: #64748b;">Tutor ID:</td>
              <td style="padding: 3px 0; font-weight: 600; color: #0f172a;">${escapeHtml(tutorId)}</td>
            </tr>
            <tr>
              <td style="padding: 3px 0; color: #64748b;">Position &amp; Dept:</td>
              <td style="padding: 3px 0; font-weight: 600; color: #0f172a;">${escapeHtml(position)} &bull; ${escapeHtml(department)}</td>
            </tr>
            <tr>
              <td style="padding: 3px 0; color: #64748b;">Reporting Period:</td>
              <td style="padding: 3px 0; font-weight: 600; color: #0f172a;">${periodDisplay}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0 2px 0; color: #64748b;">Total Hours Logged:</td>
              <td style="padding: 6px 0 2px 0; font-size: 15px; font-weight: 800; color: #4f46e5;">${grandTotal.toFixed(1)} Hours</td>
            </tr>
            <tr>
              <td style="padding: 3px 0; color: #64748b;">Tutor Signature:</td>
              <td style="padding: 3px 0; font-weight: 600; color: #16a34a;">Authorized &amp; Signed (${sigDate})</td>
            </tr>
          </table>
        </div>
        <p style="font-size: 13px; color: #64748b; margin-bottom: 20px;">
          The complete multi-page document with daily shift logs, tutoring sessions, and authorized signatures is attached as a PDF.
        </p>
        <p style="font-size: 14px; margin-bottom: 0;">
          Thank you,<br>
          <strong>${escapeHtml(employeeName)}</strong><br>
          <span style="font-size: 12px; color: #64748b;">${escapeHtml(tutorEmail)}</span>
        </p>
      </div>
    `;

    // Short plaintext fallback
    const emailText = `Hello Mr. Davis,

Please find attached my official completed and digitally authorized timesheet for the reporting period ${periodDisplay}.

- Tutor Name: ${employeeName} (ID: ${tutorId})
- Position: ${position} | Department: ${department}
- Reporting Period: ${periodDisplay}
- Total Hours Logged: ${grandTotal.toFixed(1)} Hours
- Status: Digitally Signed by Tutor (${sigDate})

The complete multi-page document with all daily shift records, student sessions, and signatures is attached as a PDF.

Thank you,
${employeeName}
${tutorEmail}`;

    // Update UI into Loading State
    if (statusBanner) {
      statusBanner.style.display = 'none';
      statusBanner.className = '';
      statusBanner.innerHTML = '';
    }
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.innerHTML = '<span class="btn-spinner"></span> Generating Timesheet PDF...';
    }
    if (downloadBtn) downloadBtn.disabled = true;
    if (closeBtn) closeBtn.disabled = true;

    try {
      // 1. Generate full timesheet PDF document matching download design & colors
      const pdfDoc = await generateTimesheetPDFDocument();

      // 2. Update button label to indicate email transmission
      if (sendBtn) {
        sendBtn.innerHTML = '<span class="btn-spinner"></span> Sending to Supervisor (Benjamin Davis)...';
      }

      // 3. Send via Serverless API endpoint
      const response = await fetch('/api/send-timesheet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: 'bdavis1@livingstone.edu',
          cc: tutorEmail,
          tutorName: employeeName,
          tutorEmail: tutorEmail,
          tutorId: tutorId,
          position: position,
          dept: department,
          periodDisplay: periodDisplay,
          totalHours: grandTotal,
          sigDate: sigDate,
          subject: subject,
          html: emailHtml,
          text: emailText,
          pdfBase64: pdfDoc.base64Data,
          pdfFilename: pdfDoc.filename
        })
      });

      const result = await response.json().catch(() => ({}));

      if (!response.ok || !result.success) {
        throw new Error(result.error || `Server responded with status ${response.status}`);
      }

      // 4. CONFIRM SUBMISSION ONLY AFTER SUCCESSFUL SEND
      timesheetState.isSubmitted = true;
      timesheetState.submittedAt = result.timestamp || new Date().toISOString();
      executeAutoSave({ commitArchive: true });

      // Switch to Confirmed Submission View
      const finalizeView = document.getElementById('modal-finalize-view');
      const submittedView = document.getElementById('modal-submitted-view');
      if (finalizeView) finalizeView.style.display = 'none';
      if (submittedView) submittedView.style.display = 'block';

      // Populate Receipt Details
      const receiptTutorEmail = document.getElementById('receipt-tutor-email');
      const receiptPdfFilename = document.getElementById('receipt-pdf-filename');
      const receiptTotalHours = document.getElementById('receipt-total-hours');
      const receiptTimestamp = document.getElementById('receipt-timestamp');

      if (receiptTutorEmail) receiptTutorEmail.textContent = tutorEmail;
      if (receiptPdfFilename) receiptPdfFilename.textContent = pdfDoc.filename;
      if (receiptTotalHours) receiptTotalHours.textContent = `${grandTotal.toFixed(1)} Hours`;
      if (receiptTimestamp) receiptTimestamp.textContent = new Date(result.timestamp || Date.now()).toLocaleString();

      if (window.lucide) {
        lucide.createIcons();
      }

    } catch (err) {
      console.error('Timesheet transmission failed:', err);
      // Re-enable buttons
      if (sendBtn) {
        sendBtn.disabled = false;
        sendBtn.innerHTML = '<i data-lucide="send" style="width: 1.1rem; height: 1.1rem; color: #4f46e5;"></i> Send to Boss with PDF Attachment';
      }
      if (downloadBtn) downloadBtn.disabled = false;
      if (closeBtn) closeBtn.disabled = false;

      if (window.lucide) {
        lucide.createIcons();
      }

      if (statusBanner) {
        statusBanner.className = 'alert-banner-error';
        statusBanner.innerHTML = `
          <strong>⚠️ Submission Failed:</strong> ${escapeHtml(err.message || 'Unable to deliver timesheet email.')}<br>
          <small style="margin-top: 5px; display: block; color: #7f1d1d;">
            Your timesheet has <strong>NOT</strong> been submitted yet. Please check your connection or contact your administrator. You can also download the PDF directly using the button above.
          </small>
        `;
        statusBanner.style.display = 'block';
      }
    }
  }

  // Form Submit validation checks
  document.getElementById('timesheet-form').addEventListener('submit', (e) => {
    e.preventDefault();
    
    // Check Tutor signature
    if (!timesheetState.signatures.employee) {
      alert('Required Field Missing: Please sign the Tutor Signature canvas before submitting.');
      return;
    }

    // Check & Validate Tutor Email before submitting
    let tutorEmail = (document.getElementById('emp-email')?.value || '').trim();
    if (!tutorEmail) {
      tutorEmail = (localStorage.getItem(TUTOR_STORAGE_KEYS.EMAIL) || '').trim();
      if (tutorEmail && document.getElementById('emp-email')) {
        document.getElementById('emp-email').value = tutorEmail;
      }
    }

    if (!tutorEmail) {
      alert('Required Field Missing: Please enter the Tutor Email before submitting.');
      document.getElementById('emp-email')?.focus();
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(tutorEmail)) {
      alert('Please enter a valid email address for the tutor (e.g. tutor@livingstone.edu).');
      document.getElementById('emp-email')?.focus();
      return;
    }

    // Persist tutor profile immediately across all visits & sessions
    saveTutorEmail(tutorEmail);
    const empNameVal = document.getElementById('emp-name')?.value.trim();
    if (empNameVal) localStorage.setItem(TUTOR_STORAGE_KEYS.NAME, empNameVal);
    const empIdVal = document.getElementById('emp-id')?.value.trim();
    if (empIdVal) localStorage.setItem(TUTOR_STORAGE_KEYS.ID, empIdVal);
    
    // Verify shifts hours validation checks
    let hasValidationError = false;
    timesheetState.weeks.forEach((week, wIdx) => {
      week.forEach((day) => {
        if ((day.in1 && !day.out1) || (!day.in1 && day.out1) || (day.in2 && !day.out2) || (!day.in2 && day.out2)) {
          alert(`Week ${wIdx+1} - ${day.dayNameFull}: Complete both In and Out timestamps for logged shifts.`);
          hasValidationError = true;
        }
      });
    });

    if (hasValidationError) return;

    // Lock inputs and save submitted state
    updateSubmitLockState(true);
    executeAutoSave({ commitArchive: true });

    // Make sure modal-tutor-email is populated and unlocked
    const modalEmailInput = document.getElementById('modal-tutor-email');
    if (modalEmailInput) {
      modalEmailInput.value = tutorEmail;
      modalEmailInput.disabled = false;
      modalEmailInput.classList.remove('cursor-not-allowed');
    }
    const badge = document.getElementById('modal-email-status-badge');
    if (badge) badge.style.display = 'inline-block';

    // Reset views: Show finalize view, hide submitted view
    const finalizeView = document.getElementById('modal-finalize-view');
    const submittedView = document.getElementById('modal-submitted-view');
    if (finalizeView) finalizeView.style.display = 'block';
    if (submittedView) submittedView.style.display = 'none';

    // Clear any previous status banner
    const statusBanner = document.getElementById('email-status-banner');
    if (statusBanner) {
      statusBanner.style.display = 'none';
      statusBanner.className = '';
      statusBanner.innerHTML = '';
    }

    const sendBtn = document.getElementById('btn-send-email');
    if (sendBtn) {
      sendBtn.disabled = false;
      sendBtn.innerHTML = '<i data-lucide="send" style="width: 1.1rem; height: 1.1rem; color: #4f46e5;"></i> Send to Boss with PDF Attachment';
    }
    const downloadBtn = document.getElementById('btn-download-pdf');
    if (downloadBtn) downloadBtn.disabled = false;
    const closeBtn = document.getElementById('btn-close-modal');
    if (closeBtn) closeBtn.disabled = false;

    if (window.lucide) {
      lucide.createIcons();
    }

    document.getElementById('modal-success').classList.remove('hidden');
  });

  // Success Modal Actions
  document.getElementById('btn-send-email').addEventListener('click', () => {
    sendTimesheetEmail();
  });

  document.getElementById('btn-download-pdf').addEventListener('click', () => {
    downloadTimesheetPDFDirectly();
  });

  document.getElementById('btn-download-copy-pdf')?.addEventListener('click', () => {
    downloadTimesheetPDFDirectly();
  });

  document.getElementById('btn-done-submitted')?.addEventListener('click', () => {
    document.getElementById('modal-success').classList.add('hidden');
  });

  document.getElementById('btn-close-modal').addEventListener('click', () => {
    document.getElementById('modal-success').classList.add('hidden');
  });

  // Multi-page Institutional PDF Document Generator (Letter Landscape)
  async function generateTimesheetPDFDocument() {
    buildPrintLayout();
    const printLayout = document.getElementById('print-layout');
    if (!printLayout) throw new Error('Print layout element (#print-layout) was not found.');

    // Reveal print layout in export mode so html2canvas can compute geometry and layout
    printLayout.classList.add('pdf-export-mode');

    if (window.lucide) {
      lucide.createIcons();
    }

    // Wait for DOM paint and logo/images to be decoded
    const images = printLayout.querySelectorAll('img');
    await Promise.all(Array.from(images).map(img => {
      if (img.complete) return Promise.resolve();
      return new Promise(res => {
        img.onload = res;
        img.onerror = res;
      });
    }));

    await new Promise(resolve => setTimeout(resolve, 150));

    const weekPages = printLayout.querySelectorAll('.pdf-week-page');
    if (!weekPages || weekPages.length === 0) {
      printLayout.classList.remove('pdf-export-mode');
      throw new Error('No timesheet week pages available.');
    }

    const jsPDF = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
    if (!jsPDF || !window.html2canvas) {
      printLayout.classList.remove('pdf-export-mode');
      throw new Error('PDF generator libraries (jsPDF/html2canvas) are not loaded.');
    }

    // Letter landscape: 279.4mm x 215.9mm
    const pdf = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'letter',
      compress: true
    });

    const pageWidth = 279.4;
    const pageHeight = 215.9;
    const marginX = 8;
    const marginY = 6;
    const targetW = pageWidth - (marginX * 2);  // 263.4 mm
    const targetH = pageHeight - (marginY * 2); // 203.9 mm

    for (let i = 0; i < weekPages.length; i++) {
      const pageEl = weekPages[i];
      const canvas = await window.html2canvas(pageEl, {
        scale: 2,
        useCORS: true,
        logging: false,
        backgroundColor: '#ffffff',
        windowWidth: 1100
      });

      const imgData = canvas.toDataURL('image/jpeg', 0.95);
      const canvasAspect = canvas.height / canvas.width;
      let renderW = targetW;
      let renderH = targetW * canvasAspect;

      if (renderH > targetH) {
        renderH = targetH;
        renderW = targetH / canvasAspect;
      }

      const posX = marginX + ((targetW - renderW) / 2);
      const posY = marginY;

      if (i > 0) {
        pdf.addPage('letter', 'landscape');
      }

      pdf.addImage(imgData, 'JPEG', posX, posY, renderW, renderH);
    }

    printLayout.classList.remove('pdf-export-mode');

    const empName = (document.getElementById('emp-name')?.value.trim() || 'Tutor').replace(/[^a-zA-Z0-9_-]/g, '_');
    const periodStart = document.getElementById('period-start')?.value || 'Start';
    const periodEnd = document.getElementById('period-end')?.value || 'End';
    const filename = `Timesheet_${empName}_${periodStart}_to_${periodEnd}.pdf`;

    const dataUriString = pdf.output('datauristring');
    const base64Data = dataUriString.split(',')[1];
    const blob = pdf.output('blob');

    return {
      pdf,
      blob,
      filename,
      base64Data,
      dataUriString
    };
  }

  // Direct PDF Downloader
  async function downloadTimesheetPDFDirectly() {
    if (!timesheetState.weeks || timesheetState.weeks.length === 0) {
      alert('Please select a valid reporting period containing at least one working day (Mon–Sat) before downloading the PDF.');
      return;
    }
    const downloadBtns = [
      document.getElementById('btn-download-pdf'),
      document.getElementById('btn-download-copy-pdf'),
      document.getElementById('btn-download-pdf-footer')
    ].filter(Boolean);

    const origTexts = downloadBtns.map(b => b.innerHTML);
    downloadBtns.forEach(b => {
      b.disabled = true;
      b.innerHTML = '<span class="btn-spinner"></span> Generating PDF...';
    });

    try {
      const pdfDoc = await generateTimesheetPDFDocument();
      pdfDoc.pdf.save(pdfDoc.filename);
    } catch (err) {
      console.error('Direct PDF export error, falling back to print dialog:', err);
      generateTimesheetPDF();
    } finally {
      downloadBtns.forEach((b, idx) => {
        b.disabled = false;
        b.innerHTML = origTexts[idx];
      });
      if (window.lucide) {
        lucide.createIcons();
      }
    }
  }

  // Print PDF Generator
  function generateTimesheetPDF() {
    buildPrintLayout();
    window.print();
  }

  // Hook beforeprint event as well
  window.addEventListener('beforeprint', () => {
    buildPrintLayout();
  });

  // Initial build of print layout so it is always pre-rendered in DOM
  buildPrintLayout();
});

// Multi-page PDF / Print Layout Generator — 1:1 Visual App Mirror with All Weeks Visible
function buildPrintLayout() {
  syncSignatureData();
  const printLayout = document.getElementById('print-layout');
  if (!printLayout) return;

  const empName = document.getElementById('emp-name')?.value.trim() || 'Student Tutor';
  const empEmail = document.getElementById('emp-email')?.value.trim() || localStorage.getItem(TUTOR_STORAGE_KEYS.EMAIL) || '';
  const empId = document.getElementById('emp-id')?.value.trim() || 'N/A';
  const position = document.getElementById('emp-position')?.value.trim() || 'Tutor';
  const dept = document.getElementById('emp-dept')?.value.trim() || 'Success Center';
  const periodStart = document.getElementById('period-start')?.value || '';
  const periodEnd = document.getElementById('period-end')?.value || '';
  const periodDisplay = (periodStart && periodEnd) 
    ? `${formatDateString(periodStart)} – ${formatDateString(periodEnd)}`
    : 'Not Specified';

  const validWeeks = (timesheetState.weeks || []).filter(w => Array.isArray(w) && w.length > 0);
  if (validWeeks.length === 0) {
    printLayout.innerHTML = '';
    return;
  }

  // Calculate totals for all weeks
  let weekSums = [];
  let grandTotal = 0;
  validWeeks.forEach(week => {
    let wSum = 0;
    week.forEach(day => {
      wSum += (Number(day.hours) || 0);
    });
    weekSums.push(wSum);
    grandTotal += wSum;
  });

  const employeeSig = timesheetState.signatures.employee;
  const supervisorSig = timesheetState.signatures.supervisor;
  const payrollSig = timesheetState.signatures.payroll;
  const employeeSigDate = timesheetState.signatureDates.employee;
  const supervisorSigDate = timesheetState.signatureDates.supervisor;
  const payrollSigDate = timesheetState.signatureDates.payroll;

  const totalWeeks = validWeeks.length;
  let html = '<div class="pdf-document-root">';

  validWeeks.forEach((week, wIdx) => {
    const weekNum = wIdx + 1;
    const weekTotal = weekSums[wIdx] || 0;
    const firstDayDate = week[0]?.date ? formatDateString(week[0].date) : '';
    const lastDayDate = week[week.length - 1]?.date ? formatDateString(week[week.length - 1].date) : '';
    const weekDateRange = (firstDayDate && lastDayDate && firstDayDate !== lastDayDate)
      ? `${firstDayDate} – ${lastDayDate}`
      : (firstDayDate || `Week ${weekNum}`);
    const isFirstPage = (wIdx === 0);
    const isLastPage = (wIdx === totalWeeks - 1);

    // Tab pills row showing all weeks
    let pillsHtml = '';
    validWeeks.forEach((_, pIdx) => {
      const pSum = weekSums[pIdx] || 0;
      const isActive = (pIdx === wIdx);
      pillsHtml += `
        <div class="pdf-tab-pill ${isActive ? 'active' : ''}">
          <span>Week ${pIdx + 1}</span>
          <span class="pdf-tab-pill-badge">${pSum.toFixed(1)}h</span>
        </div>
      `;
    });

    // Build table rows
    let rowsHtml = '';
    week.forEach((day, dIdx) => {
      const formattedDate = day.date ? formatDateString(day.date) : '';
      const in1Formatted = formatTime12Hour(day.in1);
      const out1Formatted = formatTime12Hour(day.out1);
      const in2Formatted = formatTime12Hour(day.in2);
      const out2Formatted = formatTime12Hour(day.out2);
      const hoursStr = (Number(day.hours) || 0).toFixed(1);
      const student = escapeHtml(day.studentName || '');
      const assignment = escapeHtml(day.assignment || '');
      const notes = escapeHtml(day.notes || '');

      let weeklyCell = '';
      if (dIdx === 0) {
        weeklyCell = `
          <td rowspan="${week.length}" class="pdf-weekly-total-cell">
            <div class="pdf-weekly-badge">
              ${weekTotal.toFixed(1)}
            </div>
          </td>
        `;
      }

      rowsHtml += `
        <tr>
          <td class="pdf-cell-date">
            <div class="pdf-date-day">${day.dayName}</div>
            <div class="pdf-date-val">${formattedDate}</div>
          </td>
          <td class="pdf-shift-cell">
            <div class="pdf-shift-box ${!in1Formatted ? 'empty' : ''}">${in1Formatted || '&nbsp;'}</div>
          </td>
          <td class="pdf-shift-cell">
            <div class="pdf-shift-box ${!out1Formatted ? 'empty' : ''}">${out1Formatted || '&nbsp;'}</div>
          </td>
          <td class="pdf-shift-cell">
            <div class="pdf-shift-box ${!in2Formatted ? 'empty' : ''}">${in2Formatted || '&nbsp;'}</div>
          </td>
          <td class="pdf-shift-cell">
            <div class="pdf-shift-box ${!out2Formatted ? 'empty' : ''}">${out2Formatted || '&nbsp;'}</div>
          </td>
          <td class="pdf-hours-cell">
            <div class="pdf-daily-pill">${hoursStr}</div>
          </td>
          ${weeklyCell}
          <td class="pdf-text-cell">
            <div class="pdf-text-box ${!student ? 'placeholder' : ''}">${student || 'Enter student name or ID...'}</div>
          </td>
          <td class="pdf-text-cell">
            <div class="pdf-text-box ${!assignment ? 'placeholder' : ''}">${assignment || 'Enter skills or assignments...'}</div>
          </td>
          <td class="pdf-text-cell">
            <div class="pdf-text-box ${!notes ? 'placeholder' : ''}">${notes || 'Enter progress notes...'}</div>
          </td>
        </tr>
      `;
    });

    html += `
      <div class="pdf-week-page" id="pdf-page-week-${weekNum}">
        <div>
          <!-- Top App Brand Navigation -->
          <div class="pdf-nav-bar">
            <div class="pdf-nav-brand">
              <img src="logo-192.png" alt="Logo" class="pdf-nav-logo">
              <div class="pdf-nav-text">
                <h1>Success Center</h1>
                <span>Digital Timesheet</span>
              </div>
            </div>
            <div class="pdf-page-indicator">
              WEEK ${weekNum} OF ${totalWeeks} &bull; ${escapeHtml(empName)}
            </div>
          </div>

          ${isFirstPage ? `
            <!-- Hero Section -->
            <div class="pdf-hero-section">
              <h2 class="pdf-hero-title">Monthly <span>Timesheet</span></h2>
              <p class="pdf-hero-subtitle">Track and record your working hours and sessions.</p>
            </div>

            <!-- Two Glass Cards: Tutor Info + Reporting Period -->
            <div class="pdf-cards-grid">
              <!-- Tutor Information Card -->
              <div class="pdf-glass-card">
                <div class="pdf-section-label">
                  <i data-lucide="user"></i> Tutor Information
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
                  <div>
                    <span class="pdf-label-mono">Tutor Name</span>
                    <div class="pdf-input-box">${escapeHtml(empName)}</div>
                  </div>
                  <div>
                    <span class="pdf-label-mono">Tutor Email</span>
                    <div class="pdf-input-box">${escapeHtml(empEmail || 'N/A')}</div>
                  </div>
                  <div>
                    <span class="pdf-label-mono">Tutor ID</span>
                    <div class="pdf-input-box">${escapeHtml(empId)}</div>
                  </div>
                  <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px;">
                    <div>
                      <span class="pdf-label-mono">Position</span>
                      <div class="pdf-input-box readonly-box">${escapeHtml(position)}</div>
                    </div>
                    <div>
                      <span class="pdf-label-mono">Department</span>
                      <div class="pdf-input-box readonly-box">${escapeHtml(dept)}</div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Reporting Period Card -->
              <div class="pdf-glass-card">
                <div class="pdf-section-label">
                  <i data-lucide="calendar-range"></i> Reporting Period
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
                  <div>
                    <span class="pdf-label-mono">Start Date</span>
                    <div class="pdf-input-box">${periodStart ? formatDisplayDate(periodStart) : 'Not specified'}</div>
                  </div>
                  <div>
                    <span class="pdf-label-mono">End Date</span>
                    <div class="pdf-input-box">${periodEnd ? formatDisplayDate(periodEnd) : 'Not specified'}</div>
                  </div>
                </div>
              </div>
            </div>
          ` : `
            <!-- Compact Meta Bar for Subsequent Pages -->
            <div class="pdf-subpage-header">
              <div>
                <span style="font-weight: 600; color: #475569;">Tutor:</span>
                <strong>${escapeHtml(empName)}</strong> <span style="color: #64748b;">(ID: ${escapeHtml(empId)})</span>
              </div>
              <div>
                <span style="font-weight: 600; color: #475569;">Reporting Period:</span>
                <strong>${periodDisplay}</strong>
              </div>
              <div>
                <span style="font-weight: 600; color: #475569;">Department:</span>
                <strong>${escapeHtml(dept)}</strong>
              </div>
            </div>
          `}

          <!-- Main Spreadsheet Card for This Week -->
          <div class="pdf-table-card">
            <!-- Week Tabs Header -->
            <div class="pdf-tab-header">
              <div class="pdf-tab-pills-row">
                ${pillsHtml}
              </div>
              <div class="pdf-week-start-date">
                <i data-lucide="calendar" style="width: 13px; height: 13px; color: #4f46e5;"></i>
                <span>Week Start Date: <strong>${weekDateRange}</strong></span>
              </div>
            </div>

            <!-- Spreadsheet Table -->
            <table class="pdf-table">
              <thead>
                <tr>
                  <th style="width: 7.5%;">Date</th>
                  <th style="width: 5%;">In</th>
                  <th style="width: 5%;">Out</th>
                  <th style="width: 5%;">In</th>
                  <th style="width: 5%;">Out</th>
                  <th style="width: 6.5%;">Daily Hours</th>
                  <th style="width: 6.8%;">Weekly Total</th>
                  <th style="width: 18%;">Student Name / ID</th>
                  <th style="width: 20.6%;">Skills / Assignments Worked On</th>
                  <th style="width: 20.6%;">Progress Notes</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>

            <!-- Weekly Total Footer -->
            <div class="pdf-week-footer">
              <span class="pdf-week-footer-label">Weekly Total</span>
              <span class="pdf-week-footer-value">${weekTotal.toFixed(1)} Hours</span>
            </div>
          </div>
        </div>

        ${isLastPage ? `
          <!-- Bottom Row on Final Page: Total Hours + 3 Signatures -->
          <div>
            <div class="pdf-bottom-row">
              <!-- Total Hours Card -->
              <div class="pdf-total-hours-card">
                <div class="pdf-total-hours-icon">
                  <i data-lucide="trending-up" style="width: 1.25rem; height: 1.25rem;"></i>
                </div>
                <div>
                  <span class="pdf-label-mono" style="color: #4f46e5; margin-bottom: 2px;">Total Hours This Period</span>
                  <div style="font-family: var(--font-display), sans-serif; font-size: 1.45rem; font-weight: 800; color: #0f172a; line-height: 1.1;">
                    ${grandTotal.toFixed(1)} <span style="font-size: 0.85rem; font-weight: 600; color: #64748b;">Hours</span>
                  </div>
                  <div style="font-size: 10px; color: #64748b; margin-top: 2px;">Reporting: ${periodDisplay}</div>
                </div>
              </div>

              <!-- Tutor Signature Card -->
              <div class="pdf-sig-card">
                <div class="pdf-section-label" style="font-size: 11.5px; margin-bottom: 4px;">
                  <i data-lucide="edit-3"></i> Tutor Signature
                </div>
                <div class="pdf-sig-canvas-box">
                  ${employeeSig ? `<img src="${employeeSig}" class="pdf-sig-img" alt="Tutor Signature">` : '<span style="font-size: 11px; color: #94a3b8; font-style: italic;">Sign here</span>'}
                </div>
                <div class="pdf-sig-date-row">
                  <span class="pdf-label-mono" style="margin-bottom: 0;">Date Signed</span>
                  <strong style="color: #0f172a;">${employeeSigDate ? formatDateString(employeeSigDate) : '________________'}</strong>
                </div>
              </div>

              <!-- Supervisor Signature Card -->
              <div class="pdf-sig-card">
                <div class="pdf-section-label" style="font-size: 11.5px; margin-bottom: 4px;">
                  <i data-lucide="user-check"></i> Supervisor Signature
                </div>
                <div class="pdf-sig-canvas-box">
                  ${supervisorSig ? `<img src="${supervisorSig}" class="pdf-sig-img" alt="Supervisor Signature">` : '<span style="font-size: 11px; color: #94a3b8; font-style: italic;">Sign here</span>'}
                </div>
                <div class="pdf-sig-date-row">
                  <span class="pdf-label-mono" style="margin-bottom: 0;">Date Signed</span>
                  <strong style="color: #0f172a;">${supervisorSigDate ? formatDateString(supervisorSigDate) : '________________'}</strong>
                </div>
              </div>

              <!-- Payroll Signature Card -->
              <div class="pdf-sig-card">
                <div class="pdf-section-label" style="font-size: 11.5px; margin-bottom: 4px;">
                  <i data-lucide="shield-check"></i> Payroll Signature
                </div>
                <div class="pdf-sig-canvas-box">
                  ${payrollSig ? `<img src="${payrollSig}" class="pdf-sig-img" alt="Payroll Signature">` : '<span style="font-size: 11px; color: #94a3b8; font-style: italic;">Sign here</span>'}
                </div>
                <div class="pdf-sig-date-row">
                  <span class="pdf-label-mono" style="margin-bottom: 0;">Date Signed</span>
                  <strong style="color: #0f172a;">${payrollSigDate ? formatDateString(payrollSigDate) : '________________'}</strong>
                </div>
              </div>
            </div>

            <!-- Footer Note -->
            <div class="pdf-doc-footer-note">
              <i data-lucide="lock" style="width: 11px; height: 11px;"></i>
              <span>Your timesheet will be reviewed before final approval &bull; Livingstone College Student Success Center</span>
            </div>
          </div>
        ` : `
          <!-- Page Number on Intermediate Pages -->
          <div style="font-size: 10px; color: #94a3b8; text-align: right; padding-top: 4px;">
            Page ${weekNum} of ${totalWeeks} &bull; Livingstone College Student Success Center
          </div>
        `}
      </div>
    `;
  });

  html += '</div>';

  printLayout.innerHTML = html;
  if (window.lucide) {
    lucide.createIcons();
  }
}
