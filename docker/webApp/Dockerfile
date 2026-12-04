#  IRIS Source Code
#  Copyright (C) 2021 - Airbus CyberSecurity (SAS)
#  ir@cyberactionlab.net
#
#  This program is free software; you can redistribute it and/or
#  modify it under the terms of the GNU Lesser General Public
#  License as published by the Free Software Foundation; either
#  version 3 of the License, or (at your option) any later version.
#
#  This program is distributed in the hope that it will be useful,
#  but WITHOUT ANY WARRANTY; without even the implied warranty of
#  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
#  Lesser General Public License for more details.
#
#  You should have received a copy of the GNU Lesser General Public License
#  along with this program; if not, write to the Free Software Foundation,
#  Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA.

####################
# COMPILE JS IMAGE #
####################
# Node runs only here, at build time: only /ui/dist/ leaves this stage. It is
# named by its patch release on a named Alpine, as the Python stages are: a
# floating tag such as node:26-alpine drifts (a local build keeps whatever it
# pulled first). Move it with docker-compose.dev.yml's new-ui service,
# ci.yml's node-version and e2e's @types/node.
FROM node:26.14.0-alpine3.24 AS compile-js-image

COPY ui/ /ui

RUN rm -rf /ui/{node_modules,dist}

WORKDIR /ui

RUN npm ci --legacy-peer-deps
RUN npm run build

#################
# COMPILE IMAGE #
#################
# Both Python stages name the same patch release: a minor tag such as
# python:3.14 drifts (a local build keeps whatever it pulled first), and the
# venv built here must run on the interpreter of the stage below. Move the two
# together, with .devcontainer/Dockerfile.
FROM python:3.14.10-trixie AS compile-image
RUN apt-get update

RUN python -m venv /opt/venv
# Make sure we use the virtualenv:
ENV PATH="/opt/venv/bin:$PATH"

COPY source/dependencies /dependencies
COPY source/requirements.txt /

RUN pip3 install -r requirements.txt

###############
# BUILD IMAGE #
###############
FROM python:3.14.10-slim-trixie AS iriswebapp
ENV PYTHONUNBUFFERED=1 DOCKERIZED=1

COPY --from=compile-image /opt/venv /opt/venv

# Make sure we use the virtualenv:
ENV PATH="/opt/venv/bin:$PATH"

# Define specific admin password at creation
#ENV IRIS_ADM_PASSWORD="MySuperFirstPasswordIWant"

RUN apt update
RUN apt install -y postgresql-client curl

RUN mkdir /iriswebapp/
RUN mkdir -p /home/iris/certificates/{rootCA,web_certificates}
RUN mkdir -p /home/iris/user_templates
RUN mkdir -p /home/iris/server_data
RUN mkdir -p /home/iris/server_data/backup
RUN mkdir -p /home/iris/server_data/custom_assets
RUN mkdir -p /home/iris/server_data/datastore

WORKDIR /iriswebapp

COPY docker/webApp/iris-entrypoint.sh .
COPY docker/webApp/wait-for-iriswebapp.sh .
COPY ./source .

COPY --from=compile-js-image /ui/dist/ /iriswebapp/static/

RUN chmod +x iris-entrypoint.sh
RUN chmod +x wait-for-iriswebapp.sh
#ENTRYPOINT [ "./iris-entrypoint.sh" ]
