FROM nginx:1.27-alpine

RUN rm -f /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/nginx.conf
COPY conf.d/incident-flow.conf /etc/nginx/conf.d/incident-flow.conf

EXPOSE 80