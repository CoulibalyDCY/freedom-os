import { useMemo, useState } from 'react';
import { useFS } from '../store';
import { Button, Card, Field, MoneyInput, cx, inputCls } from '../components';
import { buildICS, completeReminder, upcomingReminders, type ReminderItem } from '../../engine/reminders';
import type { Repeat, ReminderSettings } from '../../engine/types';
import { addDays, uid } from '../../engine/util';

const REPEAT: [Repeat, string][] = [
  ['none', 'Une fois'],
  ['daily', 'Chaque jour'],
  ['weekly', 'Chaque semaine'],
  ['monthly', 'Chaque mois'],
  ['yearly', 'Chaque année'],
];

const KIND_LABEL: Record<ReminderItem['kind'], string> = { custom: 'Personnel', due: 'Échéance', savings: 'Épargne', weekly: 'Bilan', risk: 'Risque', debt_end: 'Fin d’échéancier' };

const dayLabel = (d: string, today: string) => (d < today ? 'En retard' : d === today ? 'Aujourd’hui' : d === addDays(today, 1) ? 'Demain' : new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }));

function appUrl() {
  return location.origin + location.pathname;
}

async function deliverIcs(text: string): Promise<string> {
  const name = 'freedom-os-rappels.ics';
  const file = new File([text], name, { type: 'text/calendar' });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Rappels Freedom OS' });
      return 'Fichier partagé. Choisissez « Calendrier » ou ouvrez-le depuis Fichiers, puis « Tout ajouter ».';
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return 'Partage annulé.';
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return 'Fichier généré. Ouvrez-le, puis touchez « Tout ajouter » pour l’importer dans le Calendrier.';
}

export function Reminders() {
  const { state, today, update } = useFS();
  const items = useMemo(() => upcomingReminders(state, today, 30), [state, today]);
  const cfg = state.reminderSettings;
  const setCfg = <K extends keyof ReminderSettings>(k: K, v: ReminderSettings[K]) => update('reminders.settings', (s) => ({ ...s, reminderSettings: { ...s.reminderSettings, [k]: v } }), `${String(k)} = ${String(v)}`);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(addDays(today, 1));
  const [time, setTime] = useState('09:00');
  const [repeat, setRepeat] = useState<Repeat>('none');
  const [msg, setMsg] = useState('');
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');

  const add = () => {
    update('reminders.add', (s) => ({ ...s, reminders: [...s.reminders, { id: uid('rem'), title: title.trim(), note: note.trim() || undefined, date, time, repeat, active: true }] }), title);
    setTitle('');
    setNote('');
  };

  const done = (r: ReminderItem) => {
    if (r.source === 'custom') update('reminders.done', (s) => ({ ...s, reminders: s.reminders.map((x) => (x.id === r.id ? completeReminder(x, today) : x)) }), r.title);
    else update('reminders.dismiss', (s) => ({ ...s, dismissedReminders: [...s.dismissedReminders, r.id].slice(-300) }), r.title);
  };

  const remove = (id: string) => update('reminders.delete', (s) => ({ ...s, reminders: s.reminders.filter((x) => x.id !== id) }), id);

  const enableBadge = async () => {
    try {
      setPerm(await Notification.requestPermission());
    } catch {
      setPerm('unsupported');
    }
  };

  const groups = items.reduce<Record<string, ReminderItem[]>>((g, r) => {
    const k = r.overdue ? 'En retard' : dayLabel(r.date, today);
    (g[k] ??= []).push(r);
    return g;
  }, {});

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <div className="space-y-4 lg:col-span-3">
        <Card title="À venir — 30 jours" subtitle="Rappels automatiques calculés depuis votre modèle, et rappels personnels">
          {items.length === 0 ? (
            <p className="text-sm text-ink-400">Aucun rappel.</p>
          ) : (
            <div className="space-y-4">
              {Object.entries(groups).map(([day, rs]) => (
                <div key={day}>
                  <div className={cx('mb-1 text-xs font-medium first-letter:uppercase', day === 'En retard' ? 'text-rose-300' : day === 'Aujourd’hui' ? 'text-emerald-300' : 'text-ink-400')}>{day}</div>
                  <ul className="divide-y divide-ink-800 rounded-xl border border-ink-800">
                    {rs.map((r) => (
                      <li key={r.id} className="flex items-start gap-3 p-3">
                        <button aria-label="Marquer comme fait" onClick={() => done(r)} className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-ink-600 text-xs text-ink-400 hover:border-emerald-400 hover:text-emerald-300">
                          ✓
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline gap-x-2">
                            <span className="text-sm font-medium text-ink-200">{r.title}</span>
                            <span className="text-[11px] text-ink-400">
                              {r.time} · {KIND_LABEL[r.kind]}
                            </span>
                          </div>
                          {r.note && <p className="mt-0.5 text-sm text-ink-400">{r.note}</p>}
                        </div>
                        {r.source === 'custom' && (
                          <button aria-label="Supprimer" onClick={() => remove(r.id)} className="p-1 text-ink-400 hover:text-rose-400">
                            ✕
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Notifications sur l’iPhone" subtitle="Une app web ne peut pas se réveiller seule : le Calendrier iOS se charge des alertes">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-200">
            <li>Touchez « Ajouter au Calendrier » : un fichier de rappels est généré avec vos réglages.</li>
            <li>Choisissez Calendrier (ou ouvrez le fichier), puis « Tout ajouter ».</li>
            <li>Les alertes s’affichent ensuite à l’heure prévue, même app fermée.</li>
          </ol>
          <p className="mt-2 text-[11px] text-ink-400">Refaites l’export après un changement d’échéances. Selon la version d’iOS, un nouvel import peut créer des doublons : supprimez alors l’ancien calendrier « Freedom OS ». Le calendrier peut être synchronisé dans iCloud : activez le mode discret pour n’y écrire aucun montant.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={async () => setMsg(await deliverIcs(buildICS(state, today, { appUrl: appUrl() })))}>Ajouter au Calendrier</Button>
          </div>
          {msg && <p className="mt-2 text-sm text-ink-200">{msg}</p>}
          <div className="mt-4 border-t border-ink-800 pt-3 text-sm">
            <div className="text-ink-200">Pastille sur l’icône</div>
            <p className="text-xs text-ink-400">Affiche le nombre de rappels du jour sur l’icône de l’app (iOS 16.4+, app installée sur l’écran d’accueil). Elle se met à jour à chaque ouverture.</p>
            {perm === 'granted' ? <p className="mt-2 text-xs text-emerald-300">Activée.</p> : perm === 'denied' ? <p className="mt-2 text-xs text-rose-300">Refusée : réactivez-la dans Réglages iOS → Notifications → Freedom OS.</p> : perm === 'unsupported' ? <p className="mt-2 text-xs text-ink-400">Non disponible sur cet appareil ou ce navigateur.</p> : <Button variant="ghost" className="mt-2" onClick={enableBadge}>Activer la pastille</Button>}
          </div>
        </Card>
      </div>

      <div className="space-y-4 lg:col-span-2">
        <Card title="Nouveau rappel">
          <div className="space-y-3">
            <Field label="Titre">
              <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex. Envoyer le préavis du bail" />
            </Field>
            <Field label="Détail (facultatif)">
              <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date">
                <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label="Heure">
                <input type="time" className={inputCls} value={time} onChange={(e) => setTime(e.target.value)} />
              </Field>
            </div>
            <Field label="Répétition">
              <select className={inputCls} value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat)}>
                {REPEAT.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Button onClick={add} disabled={!title.trim() || !date}>
              Ajouter
            </Button>
          </div>
        </Card>
        <Card title="Rappels automatiques">
          <div className="space-y-3 text-sm">
            <Toggle label="Veille des échéances" hint="Prélèvements à partir du seuil ci-dessous" checked={cfg.dueAlerts} onChange={(v) => setCfg('dueAlerts', v)} />
            {cfg.dueAlerts && (
              <Field label="Seuil (€)">
                <MoneyInput value={cfg.dueThreshold} onChange={(v) => setCfg('dueThreshold', v)} />
              </Field>
            )}
            <Toggle label="Épargne le lendemain de la paie" hint={`Objectif actuel : ${(state.profile.monthlySavingsGoal / 100).toLocaleString('fr-FR')} €`} checked={cfg.savingsAfterPayday} onChange={(v) => setCfg('savingsAfterPayday', v)} />
            <Toggle label="Bilan et export du dimanche" checked={cfg.weeklyReview} onChange={(v) => setCfg('weeklyReview', v)} />
            <Toggle label="Risque de découvert (10 jours)" hint="Dans l’app uniquement" checked={cfg.overdraftRisk} onChange={(v) => setCfg('overdraftRisk', v)} />
            <Toggle label="Briefing du matin (8 h)" hint="Calendrier uniquement" checked={cfg.morningBriefing} onChange={(v) => setCfg('morningBriefing', v)} />
            <Toggle label="Mode discret" hint="Aucun montant écrit dans le calendrier" checked={cfg.hideAmountsInCalendar} onChange={(v) => setCfg('hideAmountsInCalendar', v)} />
            <Field label="Heure des rappels automatiques">
              <input type="time" className={inputCls} value={cfg.defaultTime} onChange={(e) => e.target.value && setCfg('defaultTime', e.target.value)} />
            </Field>
          </div>
        </Card>
      </div>
    </div>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-3">
      <span>
        <span className="text-ink-200">{label}</span>
        {hint && <span className="block text-xs text-ink-400">{hint}</span>}
      </span>
      <input type="checkbox" className="mt-1 h-5 w-5 accent-emerald-400" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
