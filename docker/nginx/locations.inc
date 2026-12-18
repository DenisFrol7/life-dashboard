root /usr/share/nginx/html;
index index.html;

# Match Spring's multipart request limit for imports and uploads.
client_max_body_size 50m;
proxy_cache off;
proxy_read_timeout 10m;

location ^~ /api/books/covers/ {
    proxy_pass http://backend:8080;
    add_header Cache-Control $cover_cache_control;
}

location ~ ^/api(/|$) {
    gzip on;
    gzip_types application/json;
    gzip_vary on;
    proxy_pass http://backend:8080;
    proxy_hide_header Cache-Control;
    add_header Cache-Control "no-store" always;
}

location ^~ /assets/ {
    try_files $uri =404;
    add_header Cache-Control $asset_cache_control;
}

location = /manifest.webmanifest {
    types { application/manifest+json webmanifest; }
    try_files $uri =404;
    add_header Cache-Control $document_cache_control;
}

location = /index.html {
    # A rebuilt HTML file can share the previous file's size and timestamp.
    etag off;
    if_modified_since off;
    add_header Cache-Control $document_cache_control;
}

location ~ \.[^/]+$ {
    try_files $uri =404;
    add_header Cache-Control $document_cache_control;
}

location / {
    try_files $uri $uri/ /index.html;
}
