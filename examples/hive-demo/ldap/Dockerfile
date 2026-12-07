FROM alpine:3.20
RUN apk add --no-cache openldap openldap-back-mdb openldap-clients
COPY slapd.conf /etc/openldap/slapd.conf
COPY entrypoint.sh /usr/local/bin/lucy-ldap-entrypoint
ENTRYPOINT ["/bin/sh", "/usr/local/bin/lucy-ldap-entrypoint"]
