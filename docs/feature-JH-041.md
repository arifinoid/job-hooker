# Feature JH-041 – Monitoring dashboard & alert rules

Add Prometheus metrics endpoint `/metrics` (already present) and Grafana dashboard JSON under `monitoring/grafana`. Define alerts for job ingestion lag, queue length, DB health. Add CI step to validate dashboard JSON.
