FROM python:3.12-slim

WORKDIR /locust

RUN pip install --no-cache-dir locust>=2.32.0

COPY locustfile.py .

EXPOSE 8089

CMD ["locust", "-f", "locustfile.py"]
