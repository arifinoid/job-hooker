#!/usr/bin/env python3
"""Regenerasi sample-cv.pdf. Fixture ini dipakai test parser, jadi ia IKUT ter-commit
(berada di luar /var/ yang gitignored). Jalankan: python3 make-sample-cv.py"""
import pathlib

lines = [
    "Jane Doe", "", "jane.doe@example.com | +971 50 123 4567 | Dubai, UAE", "", "",
    "SUMMARY", "Backend engineer with 8 years building distributed systems.", "", "",
    "EXPERIENCE", "", "",
    "Acme Corp | Senior Backend Engineer | Dubai, UAE | 2021 - Present",
    "- Led migration of 40 services to Kubernetes, cutting deploy time 65 percent.",
    "- Built event pipeline processing 2M events per day on Kafka and Postgres.",
    "", "",
    "Globex | Backend Engineer | Berlin, Germany | 2018 - 2021",
    "- Reduced API p95 latency from 800ms to 120ms using Redis caching.", "", "",
    "EDUCATION", "", "TU Berlin | MSc Computer Science | 2016 - 2018", "", "",
    "SKILLS", "", "Python, TypeScript, Go, Kubernetes, Kafka, Postgres, Redis, AWS, Terraform",
]

ops = ["BT", "/F1 10 Tf", "14 TL", "40 800 Td"]
for line in lines:
    esc = line.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")
    ops += [f"({esc}) Tj", "T*"]
ops.append("ET")
stream = "\n".join(ops).encode()

objs = [
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
]
out = bytearray(b"%PDF-1.4\n")
offsets = []
for i, o in enumerate(objs, 1):
    offsets.append(len(out))
    out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
xref = len(out)
out += b"xref\n0 %d\n" % (len(objs) + 1) + b"0000000000 65535 f \n"
for off in offsets:
    out += b"%010d 00000 n \n" % off
out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)

target = pathlib.Path(__file__).with_name("sample-cv.pdf")
target.write_bytes(bytes(out))
print(f"{target}: {len(out)} byte")
