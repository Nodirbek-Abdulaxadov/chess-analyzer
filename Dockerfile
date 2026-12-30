# Build bosqichi yo'q: nginx fayllarni borligicha beradi.
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html style.css /usr/share/nginx/html/
COPY js/     /usr/share/nginx/html/js/
COPY lib/    /usr/share/nginx/html/lib/
COPY engine/ /usr/share/nginx/html/engine/
COPY data/   /usr/share/nginx/html/data/
COPY pieces/ /usr/share/nginx/html/pieces/
EXPOSE 80
