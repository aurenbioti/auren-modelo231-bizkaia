#!/bin/sh
# Crea en dev/certs un certificado de cliente de PRUEBA (cliente.pfx, contraseña "prueba")
# y un certificado de servidor para el mock. No valen para la DFB real.
set -e
export MSYS_NO_PATHCONV=1   # Git Bash en Windows convertiría /C=ES en una ruta
cd "$(dirname "$0")"; mkdir -p certs; cd certs
openssl req -x509 -newkey rsa:2048 -nodes -keyout cliente.key -out cliente.crt -days 365 \
  -subj "/C=ES/O=EMPRESA PRUEBA SA/CN=PRUEBA TEST/serialNumber=IDCES-12345678Z/organizationIdentifier=VATES-A12345678"
openssl pkcs12 -export -inkey cliente.key -in cliente.crt -out cliente.pfx -passout pass:prueba
openssl req -x509 -newkey rsa:2048 -nodes -keyout servidor.key -out servidor.crt -days 365 \
  -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"
echo "Listo: dev/certs/cliente.pfx (contraseña: prueba)"
