import {
    defaultLocalResponse,
    barangayHotlines,
} from "../data/emergencyData.js";

const getLocalResponse = async ({ barangay }) => {
    if (
        barangay &&
        Object.prototype.hasOwnProperty.call(barangayHotlines, barangay)
    ) {
        return barangayHotlines[barangay];
    }

    return {
        ...defaultLocalResponse,
        organization: `${barangay} Barangay Hall`,
        location: `${barangay}, Batangas City`,
        hotlines: [],
    };
};

export { getLocalResponse };
