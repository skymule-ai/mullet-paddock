FROM ros:humble-ros-base

ENV DEBIAN_FRONTEND=noninteractive

WORKDIR /app/gateway

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        python3-colcon-common-extensions \
        python3-pip \
        ros-humble-rosidl-default-generators \
    && rm -rf /var/lib/apt/lists/*

COPY gateway/vendor/mullet_interfaces /ros_ws/src/mullet_interfaces

WORKDIR /ros_ws
RUN test -f /ros_ws/src/mullet_interfaces/package.xml \
    && . /opt/ros/humble/setup.sh \
    && colcon build --packages-select mullet_interfaces \
    && rm -rf /ros_ws/src/mullet_interfaces/.git \
    && bash -lc "source /opt/ros/humble/setup.bash && source /ros_ws/install/setup.bash && python3 -c 'from mullet_interfaces.msg import DroneHeartbeat; from mullet_interfaces.action import Takeoff, Land, ReturnHome; from std_srvs.srv import Trigger'"

WORKDIR /app/gateway

COPY gateway/pyproject.toml ./
COPY gateway/mullet_control_gateway ./mullet_control_gateway

RUN python3 -m pip install --no-cache-dir .

EXPOSE 8000

CMD ["bash", "-lc", "source /opt/ros/humble/setup.bash && source /ros_ws/install/setup.bash && exec python3 -m uvicorn mullet_control_gateway.main:app --host 0.0.0.0 --port 8000"]
