import { icon } from "./icons.js?v=20261128-7";
import { mediaHtml, pageHero } from "./components.js?v=pathway-1";
import { data, esc, fmt } from "./data.js?v=pathway-1";
import { store } from "./store.js?v=pathway-1";

const DAY_LINK = "#/study?day=";

function readingCard(study, dayNumber) {
  if (!study) return `<p>The archive reading is unavailable right now. You can still read the Scripture and work through today's prompts.</p>`;
  return `<a class="pathway-reading" href="#/read/${encodeURIComponent(study.id)}?day=${dayNumber}">
    <span class="pathway-reading-image">${mediaHtml(study)}</span>
    <span class="pathway-reading-copy">
      <span class="pathway-label">Gospel Warrior · ${fmt.minutes(study.minutes)}</span>
      <strong>${esc(study.title)}</strong>
      <span class="pathway-reading-action">Read the full study ${icon("arrowRight")}</span>
    </span>
  </a>`;
}

export async function studyPathwayPage(requestedDay) {
  const [days, index] = await Promise.all([data.pathway(), data.index().catch(() => [])]);
  const studies = new Map(index.map((study) => [study.id, study]));
  for (const study of index) {
    for (const alias of study.aliases || []) {
      if (!studies.has(alias)) studies.set(alias, study);
    }
  }

  const saved = new Set(store.pathwayDays());
  const completed = days.filter((day) => saved.has(day.study)).length;
  // Resume after the furthest day completed, so beginning mid-plan does not send
  // the reader back to day one.
  const furthestDone = days.reduce((last, entry, index) => (saved.has(entry.study) ? index : last), -1);
  const resumeIndex = [
    days.findIndex((entry, i) => i > furthestDone && !saved.has(entry.study)),
    days.findIndex((entry) => !saved.has(entry.study)),
  ].find((index) => index >= 0) ?? days.length - 1;
  const requested = Number(requestedDay);
  const dayIndex = Number.isInteger(requested) && requested >= 1 && requested <= days.length
    ? requested - 1
    : resumeIndex < 0 ? days.length - 1 : resumeIndex;
  const day = days[dayIndex];
  const number = dayIndex + 1;
  const reading = studies.get(day.study);
  const isDone = saved.has(day.study);
  const showJourney = (start, end) => days.slice(start, end).map((entry, offset) => {
    const entryNumber = start + offset + 1;
    const selected = entryNumber === number;
    return `<li><a class="pathway-day${selected ? " is-current" : ""}" href="${DAY_LINK}${entryNumber}"${selected ? ' aria-current="step"' : ""}>
      <span class="pathway-day-number"${saved.has(entry.study) ? ' data-done="true"' : ""}>${entryNumber}</span>
      <span>${esc(entry.title)}</span>
      <span class="pathway-day-check"${saved.has(entry.study) ? "" : " hidden"}>${icon("check")}<span class="pathway-sr">Completed</span></span>
    </a></li>`;
  }).join("");

  const content = `<main id="main" class="pathway-page">
    ${pageHero({
      eyebrow: "Gospel Warrior · 14-day reading plan",
      title: "Daily Study <em>Pathway</em>",
      sub: "Spend about ten minutes a day with Scripture and a Gospel Warrior teaching. Begin with prayer and trust, then put what you learn into practice.",
      crumbs: [{ label: "Home", href: "#/" }, { label: "Daily Study" }],
    })}
    <div class="container pathway-layout">
      <article class="pathway-session" aria-labelledby="pathway-day-title">
        <header class="pathway-session-head">
          <span class="pathway-label">Day ${number} of ${days.length} · ${number <= 7 ? "Draw near to God" : "Live what you learn"}</span>
          <h2 id="pathway-day-title">${esc(day.title)}</h2>
        </header>
        <section class="pathway-step" aria-labelledby="pathway-read">
          <h3 id="pathway-read">${icon("bookOpen")} Read</h3>
          <figure class="pathway-verse">
            <blockquote>${esc(day.scripture.text)}</blockquote>
            <figcaption>${esc(day.scripture.ref)} · King James Version</figcaption>
          </figure>
          ${readingCard(reading, number)}
        </section>
        <section class="pathway-step">
          <h3>${icon("quoteSmall")} Reflect</h3>
          <p>${esc(day.reflect)}</p>
        </section>
        <section class="pathway-step">
          <h3>${icon("heart")} Pray</h3>
          <p>${esc(day.pray)}</p>
        </section>
        <section class="pathway-step">
          <h3>${icon("leaf")} Practice</h3>
          <p>${esc(day.practice)}</p>
        </section>
        <div class="pathway-completion">
          <button class="btn btn-primary" type="button" data-study-complete aria-pressed="${isDone}">${icon("check")} <span>${isDone ? "Day completed" : "Mark day complete"}</span></button>
          <p class="pathway-finished" role="status">${completed === days.length ? "You’ve completed all 14 days." : ""}</p>
        </div>
        <nav class="pathway-pager" aria-label="Study day navigation">
          ${number > 1 ? `<a class="btn btn-outline" href="${DAY_LINK}${number - 1}">${icon("arrowLeft")} Previous day</a>` : ""}
          ${number < days.length ? `<a class="btn btn-outline" href="${DAY_LINK}${number + 1}">Next day ${icon("arrowRight")}</a>` : `<a class="btn btn-outline" href="#/collections/gospel-warrior">Explore Gospel Warrior ${icon("arrowRight")}</a>`}
        </nav>
      </article>
      <aside class="pathway-plan" aria-labelledby="pathway-plan-title">
        <h2 id="pathway-plan-title">Your study plan</h2>
        <p class="pathway-progress-label" aria-live="polite">${completed} of ${days.length} days complete</p>
        <progress class="pathway-progress" aria-label="Days completed" value="${completed}" max="${days.length}">${completed} of ${days.length}</progress>
        <p class="pathway-note">Go at your own pace. Progress is saved in this browser.</p>
        <nav aria-label="All study days">
          <h3 class="pathway-label">Week 1 · Draw near to God</h3>
          <ol class="pathway-day-list" role="list">${showJourney(0, 7)}</ol>
          <h3 class="pathway-label">Week 2 · Live what you learn</h3>
          <ol class="pathway-day-list" start="8" role="list">${showJourney(7, days.length)}</ol>
        </nav>
      </aside>
    </div>
  </main>`;

  return {
    title: `Daily Study Pathway · Day ${number} — Spiritual Hunger`,
    content,
    mount(root) {
      const button = root.querySelector("[data-study-complete]");
      const progress = root.querySelector(".pathway-progress");
      const progressLabel = root.querySelector(".pathway-progress-label");
      const finished = root.querySelector(".pathway-finished");
      const activeDay = root.querySelector(".pathway-day.is-current");
      button.addEventListener("click", () => {
        const done = button.getAttribute("aria-pressed") !== "true";
        const savedDays = new Set(store.setPathwayDay(day.study, done));
        const count = days.filter((entry) => savedDays.has(entry.study)).length;
        button.setAttribute("aria-pressed", String(done));
        button.querySelector("span").textContent = done ? "Day completed" : "Mark day complete";
        progress.value = count;
        progressLabel.textContent = `${count} of ${days.length} days complete`;
        const dayNumber = activeDay.querySelector(".pathway-day-number");
        if (done) dayNumber.setAttribute("data-done", "true");
        else dayNumber.removeAttribute("data-done");
        activeDay.querySelector(".pathway-day-check").hidden = !done;
        finished.textContent = count === days.length ? "You’ve completed all 14 days." : "";
        // Pin this session so reloading it does not jump to the next unread day.
        history.replaceState(null, "", `${DAY_LINK}${number}`);
      });
    },
  };
}
