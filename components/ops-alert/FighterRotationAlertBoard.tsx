"use client";

import { useEffect, useMemo, useState } from "react";
import { Bell, CalendarDays, Clock3, MessageSquare, PawPrint, TriangleAlert } from "lucide-react";
import { GingrHandlingIcon } from "@/components/board/GingrHandlingIcon";
import { formatBoardTime } from "@/lib/board-utils";
import { toDisplayPhotoUrl } from "@/lib/gingr-photo-display";
import {
  fighterCommentLabel,
  fighterCommentsNeedLabels,
  paginateFighterComments,
  parseFighterRotationNotice,
  visibleFighterRotationDogs,
  type FighterRotationDogNotice
} from "@/lib/staff/fighter-rotation-notice";
import styles from "@/components/ops-alert/FighterRotationAlert.module.css";

type ConnectionState = "connecting" | "live" | "polling" | "offline";

const PAGE_DWELL_MS = 8_000;

type FighterRotationAlertBoardProps = {
  message?: string | null;
  dogs?: FighterRotationDogNotice[];
  clockTime?: string;
  clockDate?: string;
  connection?: ConnectionState;
  layout?: "full" | "card";
};

function remainingLabel(expiresAt: string, nowMs: number) {
  const remainingMs = Math.max(0, Date.parse(expiresAt) - nowMs);
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalSeconds <= 0) return "0 sec remaining";
  if (seconds === 0) return `${minutes} min remaining`;
  if (minutes === 0) return `${seconds} sec remaining`;
  return `${minutes} min ${seconds} sec remaining`;
}

function DogSilhouette() {
  return (
    <div className={styles.silhouette}>
      <svg viewBox="0 0 80 80" aria-hidden="true">
        <path
          fill="currentColor"
          d="M18 46c1-12 10-22 22-24 1-8 8-14 16-13 6 1 10 6 10 12 7 3 12 10 12 18 0 12-9 20-22 21-3 6-11 10-19 8-10-2-19-12-19-22zm24-12a3.2 3.2 0 1 0 .1 0z"
        />
        <path fill="currentColor" d="M24 30c-6 2-11 9-10 16 4-6 10-9 16-8-1-3-3-6-6-8zm34-2c4 5 5 12 2 18 4-2 8-7 8-13 0-4-4-7-10-5z" />
      </svg>
      <span className={styles.silhouetteLabel}>PHOTO UNAVAILABLE</span>
    </div>
  );
}

function DogPhoto({ dog }: { dog: FighterRotationDogNotice }) {
  const displayUrl = toDisplayPhotoUrl(dog.photoUrl, dog.animalId);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    setLoaded(false);
  }, [dog.animalId, displayUrl]);

  return (
    <div className={styles.photoFrame}>
      {!displayUrl || failed ? <DogSilhouette /> : null}
      {displayUrl && !failed ? (
        <img
          src={displayUrl}
          alt=""
          className={`${styles.photo} ${loaded ? "" : styles.photoPending}`}
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      ) : null}
      {displayUrl && !failed && !loaded ? <DogSilhouette /> : null}
    </div>
  );
}

function AlertCard({
  dog,
  queueIndex,
  queueCount,
  nowMs
}: {
  dog: FighterRotationDogNotice;
  queueIndex: number;
  queueCount: number;
  nowMs: number;
}) {
  const pages = useMemo(() => paginateFighterComments(dog.comments), [dog.comments]);
  const [pageIndex, setPageIndex] = useState(0);
  const page = pages[Math.min(pageIndex, pages.length - 1)] ?? dog.comments;
  const showLabels = fighterCommentsNeedLabels(dog.comments);

  useEffect(() => {
    setPageIndex(0);
  }, [dog.animalId, dog.expiresAt]);

  useEffect(() => {
    if (pages.length < 2) return;
    const timer = window.setInterval(() => {
      setPageIndex((current) => (current + 1) % pages.length);
    }, PAGE_DWELL_MS);
    return () => window.clearInterval(timer);
  }, [dog.animalId, dog.expiresAt, pages.length]);

  return (
    <article className={styles.card} role="alert" aria-live="assertive" data-fighter-rotation-alert={dog.animalId}>
      <div className={styles.alertHead}>
        <span className={styles.bellWrap} aria-hidden="true">
          <Bell />
        </span>
        <p className={styles.alertKicker}>URGENT ALERT</p>
      </div>
      <h2 className={styles.title}>FIGHTER / ROTATIONS</h2>
      <div className={styles.dogPanel}>
        <DogPhoto dog={dog} />
        <div className={styles.dogCopy}>
          <div className={styles.identity}>
            <h3 className={styles.dogName}>{dog.dogName}</h3>
            <div className={styles.badges}>
              {dog.fighter ? (
                <span className={`${styles.badge} ${styles.badgeFighter}`}>
                  <GingrHandlingIcon className={dog.fighterIconClass} title={dog.fighterIconTitle} />
                  FIGHTER
                </span>
              ) : null}
              {dog.rotation ? (
                <span className={`${styles.badge} ${styles.badgeRotation}`}>
                  <GingrHandlingIcon className={dog.rotationIconClass} title={dog.rotationIconTitle} />
                  ROTATION
                </span>
              ) : null}
            </div>
          </div>
          <div className={styles.comments}>
            <MessageSquare className={styles.commentIcon} aria-hidden />
            <div className={styles.commentBody}>
              {pages.length > 1 ? (
                <p className={styles.continued}>
                  Continued {Math.min(pageIndex, pages.length - 1) + 1} of {pages.length}
                </p>
              ) : null}
              {page.map((comment, index) => (
                <p className={styles.commentLine} key={`${comment.kind}-${index}`}>
                  {showLabels ? <span className={styles.commentLabel}>{fighterCommentLabel(comment.kind)}</span> : null}
                  {comment.text}
                </p>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className={styles.action}>
        <TriangleAlert aria-hidden />
        <span>URGENT ACTION</span>
      </div>
      <p className={styles.expires}>
        <Clock3 aria-hidden />
        <span>
          Expires {formatBoardTime(dog.expiresAt)} ({remainingLabel(dog.expiresAt, nowMs)})
          {queueCount > 1 ? <span className={styles.queueNote}>{` · Dog ${queueIndex + 1} of ${queueCount}`}</span> : null}
        </span>
      </p>
    </article>
  );
}

export function FighterRotationAlertBoard({
  message,
  dogs,
  clockTime = "--:--",
  clockDate = "LOADING",
  connection = "polling",
  layout = "full"
}: FighterRotationAlertBoardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const queue = useMemo(() => {
    if (dogs?.length) {
      return dogs.filter((dog) => Date.parse(dog.expiresAt) > nowMs);
    }
    return visibleFighterRotationDogs(message, nowMs);
  }, [dogs, message, nowMs]);

  const dog = queue[0];
  if (!dog) return null;

  const healthy = connection === "live" || connection === "polling";
  const liveLabel = connection === "offline" ? "OFFLINE" : connection === "connecting" ? "CONNECTING" : "LIVE";
  const card = <AlertCard dog={dog} queueIndex={0} queueCount={queue.length} nowMs={nowMs} />;

  if (layout === "card") {
    return (
      <div className={`${styles.bleed} ${styles.bleedCard}`}>
        <div className={`${styles.board} ${styles.boardCard}`} data-fighter-rotation-board="card">
          {card}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.bleed}>
    <div className={styles.board} data-fighter-rotation-board="full">
      <header className={styles.header}>
        <div className={styles.brand}>
          <div className={styles.logoWrap}>
            {logoFailed ? (
              <span className={styles.logoFallback}>F</span>
            ) : (
              <img
                src="/assets/fitdog/replace_f-logo.png"
                alt="Fitdog Team"
                className={styles.logo}
                draggable={false}
                onError={() => setLogoFailed(true)}
              />
            )}
          </div>
          <div>
            <h1 className={styles.brandTitle}>Fitdog Health & Social Club</h1>
            <p className={styles.brandSubtitle}>Real-Time Operations Board</p>
          </div>
        </div>
        <div className={styles.status}>
          <div className={styles.livePill}>
            <span className={styles.liveDot} aria-hidden />
            <span className={styles.liveLabel}>{liveLabel}</span>
          </div>
          <div className={styles.boardActive}>
            <span className={styles.boardActiveDot} aria-hidden />
            <span>{healthy ? "Board Active" : connection === "connecting" ? "Connecting…" : "Sync unavailable"}</span>
          </div>
        </div>
      </header>
      <div className={styles.timeRow}>
        <p className={styles.clock}>{clockTime}</p>
        <span className={styles.timeDivider} aria-hidden />
        <p className={styles.dateBlock}>
          <CalendarDays className={styles.dateIcon} aria-hidden />
          {clockDate}
        </p>
      </div>
      <div className={styles.rule} aria-hidden />
      <section className={styles.stage} aria-label="Fighter and rotation alert">
        {card}
      </section>
      <footer className={styles.footer}>
        <span className={styles.footerRule} aria-hidden />
        <PawPrint aria-hidden />
        <span>Thank you for trusting us with your pups!</span>
        <PawPrint aria-hidden />
        <span className={styles.footerRule} aria-hidden />
      </footer>
    </div>
    </div>
  );
}
