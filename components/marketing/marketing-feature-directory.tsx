"use client";

import { useState } from "react";
import { categories, features } from "./marketing-data";
import styles from "./marketing.module.css";

export function MarketingFeatureDirectory() {
  const [category, setCategory] = useState<(typeof categories)[number]>("All features");
  const visibleFeatures = category === "All features" ? features : features.filter(feature => feature.category === category);

  return (
    <>
      <div className={styles.filters} role="group" aria-label="Filter features">
        {categories.map(value => <button type="button" key={value} aria-pressed={category === value} onClick={() => setCategory(value)}>{value}</button>)}
      </div>
      <p className="sr-only" role="status">{visibleFeatures.length} features in {category}</p>
      <div className={styles.featureGrid}>
        {visibleFeatures.map(feature => (
          <article className={styles.featureCard} key={feature.title}>
            <div className={styles.featureTop}><span><feature.icon size={21} strokeWidth={1.65} aria-hidden="true" /></span>{"status" in feature && <small>{feature.status}</small>}</div>
            <h3>{feature.title}</h3>
            <p>{feature.text}</p>
          </article>
        ))}
      </div>
    </>
  );
}
